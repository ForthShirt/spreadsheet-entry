#!/usr/bin/env node
// Tiny spreadsheet formula evaluator for make.fun
// Implements the full formula subset from generator/subject/SPEC.md

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------- Value representation ----------
// A value is: { type: 'number', value: number } | { type: 'text', value: string }
//           | { type: 'bool', value: boolean } | { type: 'error', code: string }
//           | { type: 'blank' }

function num(n: number): any { return { type: 'number', value: n }; }
function txt(s: string): any { return { type: 'text', value: s }; }
function bool(b: boolean): any { return { type: 'bool', value: b }; }
function err(code: string): any { return { type: 'error', code: code }; }
function blank(): any { return { type: 'blank' }; }

const ERR_DIV0 = '#DIV/0!';
const ERR_VALUE = '#VALUE!';
const ERR_REF = '#REF!';
const ERR_NAME = '#NAME?';
const ERR_NA = '#N/A';
const ERR_NUM = '#NUM!';
const ERR_CIRC = '#CIRC!';

// ---------- Workbook parsing ----------

interface CellRef { col: number; row: number; absCol: boolean; absRow: boolean; }
interface FormulaCell { ref: string; formula: string; }

function parseRef(s: string): CellRef | null {
  const m = s.match(/^(\$?)([A-Z]+)(\$?)(\d+)$/);
  if (!m) return null;
  let col = 0;
  for (const ch of m[2]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: parseInt(m[4]), absCol: !!m[1], absRow: !!m[3] };
}

function refKey(c: CellRef): string {
  return String.fromCharCode(64 + c.col) + c.row;
}

function parseWorkbook(content: string): Map<string, { type: 'formula', formula: string } | { type: 'value', value: any }> {
  const cells = new Map();
  for (const rawLine of content.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab);
    const content_ = line.slice(tab + 1);
    const r = parseRef(ref);
    if (!r) continue;
    const key = refKey(r);
    if (content_.startsWith('=')) {
      cells.set(key, { type: 'formula', formula: content_.slice(1) });
    } else if (content_.startsWith("'")) {
      cells.set(key, { type: 'value', value: txt(content_.slice(1)) });
    } else if (content_ === 'TRUE') {
      cells.set(key, { type: 'value', value: bool(true) });
    } else if (content_ === 'FALSE') {
      cells.set(key, { type: 'value', value: bool(false) });
    } else if (/^-?\d+(\.\d+)?$/.test(content_)) {
      cells.set(key, { type: 'value', value: num(parseFloat(content_)) });
    } else {
      cells.set(key, { type: 'value', value: txt(content_) });
    }
  }
  return cells;
}

// ---------- Value coercion ----------

function toNumber(v: any): any {
  if (v.type === 'error') return v;
  if (v.type === 'number') return v;
  if (v.type === 'bool') return num(v.value ? 1 : 0);
  if (v.type === 'blank') return num(0);
  if (v.type === 'text') {
    const s = v.value.trim();
    const m = s.match(/^([+-]?)(\d*\.?\d+|\.\d+)([eE][+-]?\d+)?(%?)$/);
    if (!m) return err(ERR_VALUE);
    let n = parseFloat(m[1] + m[2] + (m[3] || ''));
    if (m[4] === '%') n /= 100;
    return num(n);
  }
  return err(ERR_VALUE);
}

function toText(v: any): any {
  if (v.type === 'error') return v;
  if (v.type === 'text') return v;
  if (v.type === 'blank') return txt('');
  if (v.type === 'bool') return txt(v.value ? 'TRUE' : 'FALSE');
  if (v.type === 'number') {
    // String(Number(x.toPrecision(15)))
    const p = v.value.toPrecision(15);
    return txt(String(Number(p)));
  }
  return txt('');
}

function toBool(v: any): any {
  if (v.type === 'error') return v;
  if (v.type === 'bool') return v;
  if (v.type === 'number') return bool(v.value !== 0);
  if (v.type === 'blank') return bool(false);
  if (v.type === 'text') {
    const u = v.value.toUpperCase();
    if (u === 'TRUE') return bool(true);
    if (u === 'FALSE') return bool(false);
    return err(ERR_VALUE);
  }
  return err(ERR_VALUE);
}

// ---------- Error propagation ----------

function firstError(...vals: any[]): any {
  for (const v of vals) {
    if (v.type === 'error') return v;
  }
  return null;
}

// ---------- Formula parser ----------

class Parser {
  private s: string;
  private i: number;

  constructor(s: string) {
    this.s = s;
    this.i = 0;
  }

  private peek(): string { return this.i < this.s.length ? this.s[this.i] : ''; }
  private next(): string { return this.s[this.i++]; }
  private ws() { while (this.peek() === ' ') this.i++; }

  parse(): any {
    this.ws();
    const node = this.parseComparison();
    console.error('DEBUG parse: AST =', JSON.stringify(node).slice(0, 300));
    this.ws();
    if (this.i < this.s.length) return err(ERR_VALUE);
    return node;
  }

  private parseComparison(): any {
    let left = this.parseConcat();
    if (firstError(left)) return left;
    while (true) {
      this.ws();
      const op = this.peek();
      if (op === '=' || op === '<' || op === '>' || op === '!') {
        this.i++;
        let op2 = '';
        if (this.peek() === '=') { op2 = '='; this.i++; }
        else if (op === '<' && this.peek() === '>') { op2 = '>'; this.i++; }
        const fullOp = op + op2;
        this.ws();
        const right = this.parseConcat();
        if (firstError(right)) return right;
        left = { type: 'binop', op: fullOp, left, right };
      } else break;
    }
    return left;
  }

  private parseConcat(): any {
    let left = this.parseAdditive();
    if (firstError(left)) return left;
    while (this.peek() === '&') {
      this.i++;
      this.ws();
      const right = this.parseAdditive();
      if (firstError(right)) return right;
      left = { type: 'binop', op: '&', left, right };
    }
    return left;
  }

  private parseAdditive(): any {
    let left = this.parseMultiplicative();
    if (firstError(left)) return left;
    while (this.peek() === '+' || this.peek() === '-') {
      const op = this.next();
      this.ws();
      const right = this.parseMultiplicative();
      if (firstError(right)) return right;
      left = { type: 'binop', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): any {
    let left = this.parsePower();
    if (firstError(left)) return left;
    while (this.peek() === '*' || this.peek() === '/') {
      const op = this.next();
      this.ws();
      const right = this.parsePower();
      if (firstError(right)) return right;
      left = { type: 'binop', op, left, right };
    }
    return left;
  }

  private parsePower(): any {
    let left = this.parsePercent();
    if (firstError(left)) return left;
    while (this.peek() === '^') {
      this.i++;
      this.ws();
      const right = this.parsePercent();
      if (firstError(right)) return right;
      left = { type: 'binop', op: '^', left, right };
    }
    return left;
  }

  private parsePercent(): any {
    const node = this.parseSign();
    if (firstError(node)) return node;
    if (this.peek() === '%') {
      this.i++;
      return { type: 'unary', op: '%', operand: node };
    }
    return node;
  }

  private parseSign(): any {
    if (this.peek() === '-') {
      this.i++;
      this.ws();
      const operand = this.parseSign();
      if (firstError(operand)) return operand;
      return { type: 'unary', op: '-', operand };
    }
    if (this.peek() === '+') {
      this.i++;
      this.ws();
      const operand = this.parseSign();
      if (firstError(operand)) return operand;
      return operand;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): any {
    this.ws();
    const ch = this.peek();
    console.error('DEBUG parsePrimary:', JSON.stringify(ch), 'at pos', this.i, 'remaining:', JSON.stringify(this.s.slice(this.i).slice(0, 20)));
    if (ch === '(') {
      this.i++;
      const node = this.parseComparison();
      this.ws();
      if (this.next() !== ')') return err(ERR_VALUE);
      return node;
    }
    if (ch === '"') {
      this.i++;
      let str = '';
      while (this.i < this.s.length) {
        const c = this.next();
        if (c === '"') {
          if (this.peek() === '"') { str += '"'; this.i++; }
          else break;
        } else str += c;
      }
      return txt(str);
    }
    if (ch === 'T' && this.s.startsWith('TRUE', this.i)) {
      this.i += 4;
      return bool(true);
    }
    if (ch === 'F' && this.s.startsWith('FALSE', this.i)) {
      this.i += 5;
      return bool(false);
    }
    // Number
    const numMatch = this.s.slice(this.i).match(/^-?\d+(\.\d+)?/);
    if (numMatch) {
      this.i += numMatch[0].length;
      return num(parseFloat(numMatch[0]));
    }
    // Reference or range or function call
    const refMatch = this.s.slice(this.i).match(/^(\$?)([A-Z]+)(\$?)(\d+)/);
    if (refMatch) {
      console.error('DEBUG refMatch matched:', refMatch[0], 'groups:', refMatch.slice(1));
      const colStr = refMatch[2];
      let col = 0;
      for (const c of colStr) col = col * 26 + (c.charCodeAt(0) - 64);
      const ref: CellRef = { col, row: parseInt(refMatch[4]), absCol: !!refMatch[1], absRow: !!refMatch[3] };
      this.i += refMatch[0].length;
      // Check for range
      this.ws();
      if (this.peek() === ':') {
        this.i++;
        this.ws();
        const refMatch2 = this.s.slice(this.i).match(/^(\$?)([A-Z]+)(\$?)(\d+)/);
        if (refMatch2) {
          let col2 = 0;
          for (const c of refMatch2[2]) col2 = col2 * 26 + (c.charCodeAt(0) - 64);
          const ref2: CellRef = { col: col2, row: parseInt(refMatch2[4]), absCol: !!refMatch2[1], absRow: !!refMatch2[3] };
          this.i += refMatch2[0].length;
          return { type: 'range', ref1: ref, ref2: ref2 };
        }
      }
      return { type: 'ref', ref };
    }
    // Function call or NAME error
    const nameMatch = this.s.slice(this.i).match(/^[A-Za-z][A-Za-z0-9]*/);
    if (nameMatch) {
      const name = nameMatch[0].toUpperCase();
      this.i += nameMatch[0].length;
      this.ws();
      if (this.peek() === '(') {
        this.i++;
        const args: any[] = [];
        while (this.peek() !== ')') {
          args.push(this.parseComparison());
          this.ws();
          if (this.peek() === ',') { this.i++; this.ws(); }
          else break;
        }
        this.ws();
        this.next(); // consume )
        return { type: 'call', name, args };
      }
      return err(ERR_NAME);
    }
    return err(ERR_VALUE);
  }
}

// ---------- Evaluator ----------

interface EvalCtx {
  cells: Map<string, { type: 'formula', formula: string } | { type: 'value', value: any }>;
  computed: Map<string, any>;
  visiting: Set<string>;
}

function evalNode(node: any, ctx: EvalCtx): any {
  if (!node) {  return err(ERR_VALUE); }
  console.error('DEBUG evalNode:', JSON.stringify(node).slice(0, 200));
  if (node.type === 'number') return node;
  if (node.type === 'text') return node;
  if (node.type === 'bool') return node;
  if (node.type === 'blank') return node;
  if (node.type === 'error') return node;

  if (node.type === 'ref') {
    const key = refKey(node.ref);
    const cell = ctx.cells.get(key);
    if (!cell) return blank();
    if (cell.type === 'value') return cell.value;
    // Formula cell - compute it
    return computeCell(key, ctx);
  }

  if (node.type === 'range') {
    // Range used as value = #VALUE!
    return err(ERR_VALUE);
  }

  if (node.type === 'call') {
    return evalCall(node, ctx);
  }

  if (node.type === 'binop') {
    const l = evalNode(node.left, ctx);
    if (firstError(l)) return l;
    const r = evalNode(node.right, ctx);
    if (firstError(r)) return r;
    return evalBinop(node.op, l, r);
  }

  if (node.type === 'unary') {
    const operand = evalNode(node.operand, ctx);
    if (firstError(operand)) return operand;
    if (node.op === '-') {
      const n = toNumber(operand);
      if (firstError(n)) return n;
      return num(-n.value);
    }
    if (node.op === '%') {
      const n = toNumber(operand);
      if (firstError(n)) return n;
      return num(n.value / 100);
    }
    return err(ERR_VALUE);
  }

  return err(ERR_VALUE);
}

function evalBinop(op: string, l: any, r: any): any {
  if (op === '&') {
    const tl = toText(l);
    if (firstError(tl)) return tl;
    const tr = toText(r);
    if (firstError(tr)) return tr;
    return txt(tl.value + tr.value);
  }

  // Comparison
  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    const el = firstError(l);
    if (el) return el;
    const er = firstError(r);
    if (er) return er;

    // Blank takes other side's type
    let lv = l, rv = r;
    if (l.type === 'blank' && r.type !== 'blank') {
      if (r.type === 'number') lv = num(0);
      else if (r.type === 'text') lv = txt('');
      else if (r.type === 'bool') lv = bool(false);
    }
    if (r.type === 'blank' && l.type !== 'blank') {
      if (l.type === 'number') rv = num(0);
      else if (l.type === 'text') rv = txt('');
      else if (l.type === 'bool') rv = bool(false);
    }

    // Type ordering: number < text < boolean
    const typeOrder: Record<string, number> = { number: 0, text: 1, bool: 2 };
    const lt = lv.type, rt = rv.type;

    let cmp: number;
    if (lt === rt) {
      if (lt === 'number') cmp = lv.value - rv.value;
      else if (lt === 'text') cmp = lv.value.toLowerCase().localeCompare(rv.value.toLowerCase());
      else cmp = (lv.value === rv.value) ? 0 : (lv.value ? 1 : -1);
    } else {
      cmp = (typeOrder[lt] || 0) - (typeOrder[rt] || 0);
    }

    let result: boolean;
    switch (op) {
      case '=': result = cmp === 0; break;
      case '<>': result = cmp !== 0; break;
      case '<': result = cmp < 0; break;
      case '>': result = cmp > 0; break;
      case '<=': result = cmp <= 0; break;
      case '>=': result = cmp >= 0; break;
      default: return err(ERR_VALUE);
    }
    return bool(result);
  }

  // Arithmetic - both to number
  const nl = toNumber(l);
  if (firstError(nl)) return nl;
  const nr = toNumber(r);
  if (firstError(nr)) return nr;

  let result: number;
  switch (op) {
    case '+': result = nl.value + nr.value; break;
    case '-': result = nl.value - nr.value; break;
    case '*': result = nl.value * nr.value; break;
    case '/': 
      if (nr.value === 0) return err(ERR_DIV0);
      result = nl.value / nr.value; break;
    case '^':
      if (nl.value === 0 && nr.value === 0) return err(ERR_NUM);
      if (nl.value === 0 && nr.value < 0) return err(ERR_DIV0);
      if (nl.value < 0 && nr.value !== Math.floor(nr.value)) return err(ERR_NUM);
      result = Math.pow(nl.value, nr.value); break;
    default: return err(ERR_VALUE);
  }

  if (!isFinite(result)) return err(ERR_NUM);
  return num(result);
}

function evalCall(node: any, ctx: EvalCtx): any {
  const name = node.name;
  const args = node.args;

  // Reference-taking functions: SUM, AVERAGE, MIN, MAX, COUNT, VLOOKUP(table), INDEX(range), MATCH(range), CONCAT
  const refArgs = ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'VLOOKUP', 'INDEX', 'MATCH', 'CONCAT'];

  if (name === 'IF') {
    if (args.length < 2 || args.length > 3) return err(ERR_VALUE);
    const cond = toBool(evalNode(args[0], ctx));
    if (firstError(cond)) return cond;
    if (cond.value) return evalNode(args[1], ctx);
    if (args.length >= 3) return evalNode(args[2], ctx);
    return bool(false);
  }

  // For ref functions, collect reference cells
  function refCells(arg: any): any[] {
    const ev = evalNode(arg, ctx);
    if (firstError(ev)) return [ev];
    if (ev.type === 'range') {
      const r1 = ev.ref1, r2 = ev.ref2;
      const cells: any[] = [];
      for (let row = Math.min(r1.row, r2.row); row <= Math.max(r1.row, r2.row); row++) {
        for (let col = Math.min(r1.col, r2.col); col <= Math.max(r1.col, r2.col); col++) {
          const key = String.fromCharCode(64 + col) + row;
          const cell = ctx.cells.get(key);
          if (!cell) { cells.push(blank()); continue; }
          cells.push(cell.type === 'value' ? cell.value : computeCell(key, ctx));
        }
      }
      return cells;
    }
    if (ev.type === 'ref') {
      const key = refKey(ev.ref);
      const cell = ctx.cells.get(key);
      if (!cell) return [blank()];
      return [cell.type === 'value' ? cell.value : computeCell(key, ctx)];
    }
    return [ev];
  }

  if (name === 'SUM' || name === 'AVERAGE' || name === 'MIN' || name === 'MAX' || name === 'COUNT') {
    let values: number[] = [];
    let hasError = false;
    let firstErr: any = null;
    for (const arg of args) {
      const cells = refCells(arg);
      for (const c of cells) {
        if (c.type === 'error') { if (!firstErr) firstErr = c; hasError = true; continue; }
        if (c.type === 'number') values.push(c.value);
        else if (c.type === 'bool') values.push(c.value ? 1 : 0);
        else if (c.type === 'text') {
          const n = toNumber(c);
          if (firstError(n)) { if (!firstErr) firstErr = n; hasError = true; continue; }
          values.push(n.value);
        }
      }
    }
    if (hasError) return firstErr!;
    if (name === 'COUNT') return num(values.length);
    if (values.length === 0) {
      if (name === 'MIN' || name === 'MAX') return num(0);
      if (name === 'AVERAGE') return err(ERR_DIV0);
      return num(0);
    }
    if (name === 'SUM') {
      let sum = 0;
      for (const v of values) sum += v;
      if (!isFinite(sum)) return err(ERR_NUM);
      return num(sum);
    }
    if (name === 'AVERAGE') {
      let sum = 0;
      for (const v of values) sum += v;
      return num(sum / values.length);
    }
    if (name === 'MIN') return num(Math.min(...values));
    return num(Math.max(...values));
  }

  if (name === 'VLOOKUP') {
    if (args.length < 3 || args.length > 4) return err(ERR_VALUE);
    const value = evalNode(args[0], ctx);
    if (firstError(value)) return value;
    const tableArg = evalNode(args[1], ctx);
    if (firstError(tableArg)) return tableArg;
    if (tableArg.type !== 'ref' && tableArg.type !== 'range') return err(ERR_VALUE);
    const colNode = evalNode(args[2], ctx);
    if (firstError(colNode)) return colNode;
    const colNum = Math.trunc(toNumber(colNode).value);
    const approx = args.length >= 4 ? toBool(evalNode(args[3], ctx)).value : true;

    // Collect table cells
    let tableCells: any[] = [];
    if (tableArg.type === 'range') {
      const r1 = tableArg.ref1, r2 = tableArg.ref2;
      for (let row = Math.min(r1.row, r2.row); row <= Math.max(r1.row, r2.row); row++) {
        const rowCells: any[] = [];
        for (let col = Math.min(r1.col, r2.col); col <= Math.max(r1.col, r2.col); col++) {
          const key = String.fromCharCode(64 + col) + row;
          const cell = ctx.cells.get(key);
          rowCells.push(cell ? (cell.type === 'value' ? cell.value : computeCell(key, ctx)) : blank());
        }
        tableCells.push(rowCells);
      }
    } else {
      const key = refKey(tableArg.ref);
      const cell = ctx.cells.get(key);
      tableCells.push([cell ? (cell.type === 'value' ? cell.value : computeCell(key, ctx)) : blank()]);
    }

    if (colNum < 1) return err(ERR_VALUE);
    if (colNum > tableCells[0].length) return err(ERR_REF);

    // Lookup in first column
    const lookupCol = tableCells.map(r => r[0]);
    let matchIdx = -1;
    if (approx) {
      // Type 1: last one at or below value
      let best = -1;
      for (let i = 0; i < lookupCol.length; i++) {
        const cell = lookupCol[i];
        if (cell.type === 'blank' || cell.type === 'error') continue;
        // Compare
        const cmp = compareValues(value, cell);
        if (cmp === null) continue; // error
        if (cmp <= 0) best = i;
        else break;
      }
      matchIdx = best;
    } else {
      // Type 0: first equal
      for (let i = 0; i < lookupCol.length; i++) {
        const cell = lookupCol[i];
        if (cell.type === 'blank' || cell.type === 'error') continue;
        if (compareValues(value, cell) === 0) { matchIdx = i; break; }
      }
    }

    if (matchIdx < 0) return err(ERR_NA);
    const resultCell = tableCells[matchIdx][colNum - 1];
    if (resultCell.type === 'blank') return blank();
    return resultCell;
  }

  if (name === 'INDEX') {
    if (args.length < 2 || args.length > 3) return err(ERR_VALUE);
    const rangeArg = evalNode(args[0], ctx);
    if (firstError(rangeArg)) return rangeArg;
    if (rangeArg.type !== 'ref' && rangeArg.type !== 'range') return err(ERR_VALUE);
    const rowNode = evalNode(args[1], ctx);
    if (firstError(rowNode)) return rowNode;
    const rowNum = Math.trunc(toNumber(rowNode).value);
    let colNum = 1;
    if (args.length >= 3) {
      const colNode = evalNode(args[2], ctx);
      if (firstError(colNode)) return colNode;
      colNum = Math.trunc(toNumber(colNode).value);
    }

    // Build grid
    let grid: any[][] = [];
    if (rangeArg.type === 'range') {
      const r1 = rangeArg.ref1, r2 = rangeArg.ref2;
      for (let row = Math.min(r1.row, r2.row); row <= Math.max(r1.row, r2.row); row++) {
        const rowCells: any[] = [];
        for (let col = Math.min(r1.col, r2.col); col <= Math.max(r1.col, r2.col); col++) {
          const key = String.fromCharCode(64 + col) + row;
          const cell = ctx.cells.get(key);
          rowCells.push(cell ? (cell.type === 'value' ? cell.value : computeCell(key, ctx)) : blank());
        }
        grid.push(rowCells);
      }
    } else {
      const key = refKey(rangeArg.ref);
      const cell = ctx.cells.get(key);
      grid.push([cell ? (cell.type === 'value' ? cell.value : computeCell(key, ctx)) : blank()]);
    }

    // With two args and single row, arg2 is column
    if (args.length === 2 && grid.length === 1 && grid[0].length > 1) {
      colNum = rowNum;
      rowNum = 1;
    }

    if (rowNum < 1 || colNum < 1) return err(ERR_VALUE);
    if (rowNum > grid.length) return err(ERR_REF);
    if (colNum > grid[0].length) return err(ERR_REF);

    const cell = grid[rowNum - 1][colNum - 1];
    if (cell.type === 'blank') return blank();
    return cell;
  }

  if (name === 'MATCH') {
    if (args.length < 2 || args.length > 3) return err(ERR_VALUE);
    const value = evalNode(args[0], ctx);
    if (firstError(value)) return value;
    const rangeArg = evalNode(args[1], ctx);
    if (firstError(rangeArg)) return rangeArg;
    if (rangeArg.type !== 'ref' && rangeArg.type !== 'range') return err(ERR_VALUE);
    const typeNode = args.length >= 3 ? evalNode(args[2], ctx) : num(1);
    if (firstError(typeNode)) return typeNode;
    const type = Math.trunc(toNumber(typeNode).value);
    if (type !== 1 && type !== 0 && type !== -1) return err(ERR_NA);

    // Build flat list (row-major)
    let list: any[] = [];
    if (rangeArg.type === 'range') {
      const r1 = rangeArg.ref1, r2 = rangeArg.ref2;
      for (let row = Math.min(r1.row, r2.row); row <= Math.max(r1.row, r2.row); row++) {
        for (let col = Math.min(r1.col, r2.col); col <= Math.max(r1.col, r2.col); col++) {
          const key = String.fromCharCode(64 + col) + row;
          const cell = ctx.cells.get(key);
          list.push(cell ? (cell.type === 'value' ? cell.value : computeCell(key, ctx)) : blank());
        }
      }
    } else {
      const key = refKey(rangeArg.ref);
      const cell = ctx.cells.get(key);
      list.push(cell ? (cell.type === 'value' ? cell.value : computeCell(key, ctx)) : blank());
    }

    // Range more than one row high and one column wide = #N/A
    if (rangeArg.type === 'range') {
      const r1 = rangeArg.ref1, r2 = rangeArg.ref2;
      const rows = Math.abs(r1.row - r2.row) + 1;
      const cols = Math.abs(r1.col - r2.col) + 1;
      if (rows > 1 && cols > 1) return err(ERR_NA);
    }

    // Lookup
    let matchIdx = -1;
    if (type === 0) {
      for (let i = 0; i < list.length; i++) {
        const cell = list[i];
        if (cell.type === 'blank' || cell.type === 'error') continue;
        if (compareValues(value, cell) === 0) { matchIdx = i; break; }
      }
    } else if (type === 1) {
      let best = -1;
      for (let i = 0; i < list.length; i++) {
        const cell = list[i];
        if (cell.type === 'blank' || cell.type === 'error') continue;
        const cmp = compareValues(value, cell);
        if (cmp === null) continue;
        if (cmp <= 0) best = i;
        else break;
      }
      matchIdx = best;
    } else {
      let best = -1;
      for (let i = 0; i < list.length; i++) {
        const cell = list[i];
        if (cell.type === 'blank' || cell.type === 'error') continue;
        const cmp = compareValues(value, cell);
        if (cmp === null) continue;
        if (cmp >= 0) best = i;
        else break;
      }
      matchIdx = best;
    }

    if (matchIdx < 0) return err(ERR_NA);
    return num(matchIdx + 1);
  }

  if (name === 'CONCAT') {
    let result = '';
    for (const arg of args) {
      const cells = refCells(arg);
      for (const c of cells) {
        if (c.type === 'error') return c;
        const t = toText(c);
        if (firstError(t)) return t;
        result += t.value;
      }
    }
    return txt(result);
  }

  if (name === 'LEFT' || name === 'RIGHT') {
    if (args.length < 1 || args.length > 2) return err(ERR_VALUE);
    const text = toText(evalNode(args[0], ctx));
    if (firstError(text)) return text;
    const n = args.length >= 2 ? Math.trunc(toNumber(evalNode(args[1], ctx)).value) : 1;
    if (firstError(toNumber(evalNode(args[1], ctx)))) return err(ERR_VALUE);
    if (n < 0) return err(ERR_VALUE);
    const s = text.value;
    if (name === 'LEFT') return txt(s.slice(0, n));
    return txt(s.slice(-n) || s.slice(Math.max(0, s.length - n)));
  }

  if (name === 'LEN') {
    const text = toText(evalNode(args[0], ctx));
    if (firstError(text)) return text;
    return num(text.value.length);
  }

  if (name === 'DATE') {
    if (args.length !== 3) return err(ERR_VALUE);
    const y = Math.trunc(toNumber(evalNode(args[0], ctx)).value);
    const m = Math.trunc(toNumber(evalNode(args[1], ctx)).value);
    const d = Math.trunc(toNumber(evalNode(args[2], ctx)).value);
    if (firstError(toNumber(evalNode(args[0], ctx))) || firstError(toNumber(evalNode(args[1], ctx))) || firstError(toNumber(evalNode(args[2], ctx)))) return err(ERR_VALUE);
    if (y < 1900 || y > 9999) return err(ERR_NUM);

    // Excel serial: days since 1899-12-30
    // Use JavaScript Date
    const msPerDay = 86400000;
    const epoch = new Date(1899, 11, 30).getTime(); // Dec 30, 1899
    // Build target date (month is 0-indexed, and Excel months can overflow)
    let totalMonths = (y - 1) * 12 + (m - 1);
    const targetYear = 1 + Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12 + 12) % 12; // 0-indexed
    const targetDate = new Date(targetYear, targetMonth, d);
    const serial = Math.floor((targetDate.getTime() - epoch) / msPerDay);

    if (serial < 61 || serial > 2958465) return err(ERR_NUM);
    return num(serial);
  }

  if (name === 'YEAR' || name === 'MONTH' || name === 'DAY') {
    if (args.length !== 1) return err(ERR_VALUE);
    const serial = Math.floor(toNumber(evalNode(args[0], ctx)).value);
    if (firstError(toNumber(evalNode(args[0], ctx)))) return err(ERR_VALUE);
    if (serial < 61 || serial > 2958465) return err(ERR_NUM);
    const msPerDay = 86400000;
    const epoch = new Date(1899, 11, 30).getTime();
    const target = new Date(epoch + serial * msPerDay);
    if (name === 'YEAR') return num(target.getFullYear());
    if (name === 'MONTH') return num(target.getMonth() + 1);
    return num(target.getDate());
  }

  return err(ERR_NAME);
}

function compareValues(a: any, b: any): number | null {
  const ea = firstError(a);
  if (ea) return null;
  const eb = firstError(b);
  if (eb) return null;

  // Blank takes other side's type
  let av = a, bv = b;
  if (a.type === 'blank' && b.type !== 'blank') {
    if (b.type === 'number') av = num(0);
    else if (b.type === 'text') av = txt('');
    else if (b.type === 'bool') av = bool(false);
  }
  if (b.type === 'blank' && a.type !== 'blank') {
    if (a.type === 'number') bv = num(0);
    else if (a.type === 'text') bv = txt('');
    else if (a.type === 'bool') bv = bool(false);
  }

  const typeOrder: Record<string, number> = { number: 0, text: 1, bool: 2 };
  const at = av.type, bt = bv.type;
  if (at !== bt) return (typeOrder[at] || 0) - (typeOrder[bt] || 0);

  if (at === 'number') return av.value - bv.value;
  if (at === 'text') return av.value.toLowerCase().localeCompare(bv.value.toLowerCase());
  return (av.value === bv.value) ? 0 : (av.value ? 1 : -1);
}

// ---------- Circular reference detection ----------

function buildDepGraph(cells: Map<string, { type: 'formula', formula: string } | { type: 'value', value: any }>): Map<string, Set<string>> {
  const deps = new Map<string, Set<string>>();
  for (const [key, cell] of cells) {
    if (cell.type !== 'formula') continue;
    const parser = new Parser(cell.formula);
    try {
      const ast = parser.parse();
      const found = new Set<string>();
      collectRefs(ast, found);
      deps.set(key, found);
    } catch {
      deps.set(key, new Set());
    }
  }
  return deps;
}

function collectRefs(node: any, found: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'ref') { found.add(refKey(node.ref)); return; }
  if (node.type === 'range') {
    const r1 = node.ref1, r2 = node.ref2;
    for (let row = Math.min(r1.row, r2.row); row <= Math.max(r1.row, r2.row); row++) {
      for (let col = Math.min(r1.col, r2.col); col <= Math.max(r1.col, r2.col); col++) {
        found.add(String.fromCharCode(64 + col) + row);
      }
    }
    return;
  }
  for (const k of Object.keys(node)) {
    if (k === 'ref1' || k === 'ref2') continue;
    collectRefs(node[k], found);
  }
}

function findCircCells(deps: Map<string, Set<string>>): Set<string> {
  // Find all nodes on cycles using Tarjan's SCC
  const circ = new Set<string>();
  const indexMap = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  let idx = 0;

  function strongconnect(v: string): void {
    indexMap.set(v, idx);
    lowlink.set(v, idx);
    idx++;
    stack.push(v);
    onStack.add(v);

    const neighbors = deps.get(v) || new Set();
    for (const w of neighbors) {
      if (!indexMap.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indexMap.get(w)!));
      }
    }

    if (lowlink.get(v) === indexMap.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) {
        for (const s of scc) circ.add(s);
      } else if (scc.length === 1) {
        // Self-loop
        if (deps.get(scc[0])?.has(scc[0])) circ.add(scc[0]);
      }
    }
  }

  for (const v of deps.keys()) {
    if (!indexMap.has(v)) strongconnect(v);
  }
  return circ;
}

// ---------- Main computation ----------

function computeCell(key: string, ctx: EvalCtx): any {
  if (ctx.computed.has(key)) return ctx.computed.get(key)!;
  if (ctx.visiting.has(key)) return err(ERR_CIRC);

  const cell = ctx.cells.get(key);
  if (!cell) return blank();
  if (cell.type === 'value') return cell.value;

  ctx.visiting.add(key);
  const parser = new Parser(cell.formula);
  let ast: any;
  try {
    ast = parser.parse();
  } catch {
    ctx.visiting.delete(key);
    ctx.computed.set(key, err(ERR_VALUE));
    return err(ERR_VALUE);
  }
    const result = evalNode(ast, ctx);
  ctx.visiting.delete(key);
  ctx.computed.set(key, result);
  return result;
}

// ---------- Output formatting ----------

function formatValue(v: any): string {
  if (v.type === 'number') {
    if (v.value === 0) return '0';
    return String(v.value);
  }
  if (v.type === 'text') return JSON.stringify(v.value);
  if (v.type === 'bool') return v.value ? 'TRUE' : 'FALSE';
  if (v.type === 'error') return v.code;
  if (v.type === 'blank') return '0';
  return '0';
}

// ---------- Process all workbooks ----------

for (const id of readdirSync(I).sort()) {
  const content = readFileSync(join(I, id, 'workbook.txt'), 'utf8');
  const cells = parseWorkbook(content);

  // Build dep graph and find circular cells
  const deps = buildDepGraph(cells);
  const circCells = findCircCells(deps);

  const ctx: EvalCtx = { cells, computed: new Map(), visiting: new Set() };
  // Mark circular cells
  for (const c of circCells) ctx.computed.set(c, err(ERR_CIRC));

  const results: string[] = [];
  for (const [key, cell] of cells) {
    if (cell.type !== 'formula') continue;
    const val = computeCell(key, ctx);
    results.push(`${key}\t${formatValue(val)}`);
  }

  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'values.txt'), results.join('\n') + (results.length ? '\n' : ''));
}

console.log('Spreadsheet evaluation complete');
