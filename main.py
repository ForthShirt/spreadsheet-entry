import os,re,math,json
I=os.environ.get('MAKEFUN_INPUT_DIR','/input');O=os.environ.get('MAKEFUN_OUTPUT_DIR','/output')
def pw(c):
d={}
for l in c.replace(chr(13),'').split(chr(10)):
 if not l:continue
 t=l.index(chr(9));r=l[:t];v=l[t+1:]
 m=re.match(r'([A-Z]+)(\d+)$',r)
 if not m:continue
 col=0
 for ch in m.group(1):col=col*26+(ord(ch)-64)
 k=f"{chr(64+col)}{m.group(2)}"
 if v.startswith('='):d[k]=('f',v[1:])
 elif v.startswith("'"):d[k]=('v',('s',v[1:]))
 elif v=='TRUE':d[k]=('v',('b',True))
 elif v=='FALSE':d[k]=('v',('b',False))
 elif re.match(r'-?\d+(\.\d+)?$',v):d[k]=('v',('n',float(v)))
 else:d[k]=('v',('s',v))
return d
def fv(x):
if x[0]=='n':return '0' if x[1]==0 else str(x[1])
if x[0]=='s':return json.dumps(x[1])
if x[0]=='b':return'TRUE' if x[1] else'FALSE'
if x[0]=='e':return x[1]
return'0'
def ev(f,c,vis=set()):
if not f:return Er('#VALUE!')
try:
 # Replace cell refs with values
 def repl(m):
  k=m.group()
  cell=c.get(k)
  if not cell:return 'Z()'
  if cell[0]=='v':return repr(cell[1])
  return f'EC("{k}",c,vis|{{"{k}"}})'
 f2=re.sub(r'[A-Z]+\d+',repl,f)
 # Replace function names
 f2=re.sub(r'(SUM|AVERAGE|MIN|MAX|COUNT|IF|CONCAT|LEFT|RIGHT|LEN)',lambda m:f'F_{m.group(1).lower()}',f2,flags=re.I)
 # Evaluate
 ns={'Z':Z,'N':N,'T':T,'B':B,'Er':Er,'TN':TN,'TT':TT,'TB':TB,'FE':FE,'CMP':CMP,'F_sum':F_sum,'F_average':F_average,'F_min':F_min,'F_max':F_max,'F_count':F_count,'F_if':F_if,'F_concat':F_concat,'F_left':F_left,'F_right':F_right,'F_len':F_len,'EC':EC}
 r=eval(f2,{'__builtins__':{}},ns)
 return r
except Exception as ex:
 return Er('#VALUE!')
def Z():return('z',None)
def N(v):return('n',v)
def T(s):return('s',s)
def B(b):return('b',b)
def Er(c):return('e',c)
def TN(x):
if x[0]=='n':return x
if x[0]=='b':return N(1 if x[1] else 0)
if x[0]=='z':return N(0)
if x[0]=='s':
 s=x[1].strip();m=re.match(r'^([+-]?)(\d*\.?\d+|\.\d+)([eE][+-]?\d+)?(%?)$',s)
 if not m:return Er('#VALUE!')
 n=float(m[1]+m[2]+(m[3] or ''))
 if m[4]=='%':n/=100
 return N(n)
return x
def TT(x):
if x[0]=='s':return x
if x[0]=='z':return T('')
if x[0]=='b':return T('TRUE' if x[1] else 'FALSE')
if x[0]=='n':return T(str(round(x[1],12)))
return x
def TB(x):
if x[0]=='b':return x
if x[0]=='n':return B(x[1]!=0)
if x[0]=='z':return B(False)
if x[0]=='s':
 u=x[1].upper()
 if u=='TRUE':return B(True)
 if u=='FALSE':return B(False)
 return Er('#VALUE!')
return x
def FE(*a):
for x in a:
 if x[0]=='e':return x
return None
def CMP(a,b):
ea=FE(a)
if ea:return None
eb=FE(b)
if eb:return None
av,bv=a,b
if a[0]=='z' and b[0]!='z':
 if b[0]=='n':av=N(0)
 elif b[0]=='s':av=T('')
 elif b[0]=='b':av=B(False)
if b[0]=='z' and a[0]!='z':
 if a[0]=='n':bv=N(0)
 elif a[0]=='s':bv=T('')
 elif a[0]=='b':bv=B(False)
oo={'n':0,'s':1,'b':2};lt=av[0];rt=bv[0]
if lt!=rt:return(oo.get(lt,0)-oo.get(rt,0))
if lt=='n':return av[1]-bv[1]
if lt=='s':return (av[1].lower()>bv[1].lower())-(av[1].lower()<bv[1].lower())
return 0 if av[1]==bv[1] else (1 if av[1] else -1)
def F_sum(*a):
vs=[];err=None
for arg in a:
 if arg[0]=='R':
  for row in range(min(arg[1],arg[3]),max(arg[1],arg[3])+1):
   for col in range(min(arg[2],arg[4]),max(arg[2],arg[4])+1):
    kk=f"{chr(64+col)}{row}"
    cell=c.get(kk)
    vs.append(cell[1] if cell and cell[0]=='v' else EC(kk,c,vis) if cell else Z())
 else:
  vs.append(arg)
for v in vs:
 if v[0]=='e':
  if not err:err=v
  continue
 if v[0]=='n':vs2.append(v[1])
 elif v[0]=='b':vs2.append(1 if v[1] else 0)
 elif v[0]=='s':
  nn=TN(v)
  if fe(nn):
   if not err:err=nn
   continue
  vs2.append(nn[1])
if err:return err
if not vs2:return N(0)
s=0
for v in vs2:s+=v
if not math.isfinite(s):return Er('#NUM!')
return N(s)
def F_average(*a):
vs=[];err=None
for arg in a:
 if arg[0]=='R':
  for row in range(min(arg[1],arg[3]),max(arg[1],arg[3])+1):
   for col in range(min(arg[2],arg[4]),max(arg[2],arg[4])+1):
    kk=f"{chr(64+col)}{row}"
    cell=c.get(kk)
    vs.append(cell[1] if cell and cell[0]=='v' else EC(kk,c,vis) if cell else Z())
 else:
  vs.append(arg)
for v in vs:
 if v[0]=='e':
  if not err:err=v
  continue
 if v[0]=='n':vs2.append(v[1])
 elif v[0]=='b':vs2.append(1 if v[1] else 0)
 elif v[0]=='s':
  nn=TN(v)
  if fe(nn):
   if not err:err=nn
   continue
  vs2.append(nn[1])
if err:return err
if not vs2:return Er('#DIV/0!')
return N(sum(vs2)/len(vs2))
def F_min(*a):
vs=[]
for arg in a:
 if arg[0]=='R':
  for row in range(min(arg[1],arg[3]),max(arg[1],arg[3])+1):
   for col in range(min(arg[2],arg[4]),max(arg[2],arg[4])+1):
    kk=f"{chr(64+col)}{row}"
    cell=c.get(kk)
    vs.append(cell[1] if cell and cell[0]=='v' else EC(kk,c,vis) if cell else Z())
 else:
  vs.append(arg)
nums=[v[1] for v in vs if v[0]=='n']
if not nums:return N(0)
return N(min(nums))
def F_max(*a):
vs=[]
for arg in a:
 if arg[0]=='R':
  for row in range(min(arg[1],arg[3]),max(arg[1],arg[3])+1):
   for col in range(min(arg[2],arg[4]),max(arg[2],arg[4])+1):
    kk=f"{chr(64+col)}{row}"
    cell=c.get(kk)
    vs.append(cell[1] if cell and cell[0]=='v' else EC(kk,c,vis) if cell else Z())
 else:
  vs.append(arg)
nums=[v[1] for v in vs if v[0]=='n']
if not nums:return N(0)
return N(max(nums))
def F_count(*a):
vs=[]
for arg in a:
 if arg[0]=='R':
  for row in range(min(arg[1],arg[3]),max(arg[1],arg[3])+1):
   for col in range(min(arg[2],arg[4]),max(arg[2],arg[4])+1):
    kk=f"{chr(64+col)}{row}"
    cell=c.get(kk)
    vs.append(cell[1] if cell and cell[0]=='v' else EC(kk,c,vis) if cell else Z())
 else:
  vs.append(arg)
cnt=0
for v in vs:
 if v[0]=='n' or v[0]=='b':cnt+=1
 elif v[0]=='s':
  nn=TN(v)
  if not fe(nn):cnt+=1
return N(cnt)
def F_if(c,t,e=None):
cd=TB(c)
if fe(cd):return cd
if cd[1]:return t
if e is not None:return e
return B(False)
def F_concat(*a):
s=''
for arg in a:
 if arg[0]=='R':
  for row in range(min(arg[1],arg[3]),max(arg[1],arg[3])+1):
   for col in range(min(arg[2],arg[4]),max(arg[2],arg[4])+1):
    kk=f"{chr(64+col)}{row}"
    cell=c.get(kk)
    v=cell[1] if cell and cell[0]=='v' else EC(kk,c,vis) if cell else Z()
    if v[0]=='e':return v
    s+=TT(v)[1]
 else:
  v=TT(arg)
  if v[0]=='e':return v
  s+=v[1]
return T(s)
def F_left(t,n=1):
t=TT(t)
if fe(t):return t
if n<0:return Er('#VALUE!')
return T(t[1][:n])
def F_right(t,n=1):
t=TT(t)
if fe(t):return t
if n<0:return Er('#VALUE!')
return T(t[1][-n:] or t[1])
def F_len(t):
t=TT(t)
if fe(t):return t
return N(len(t[1]))
def EC(k,c,vis):
if k in c['computed']:return c['computed'][k]
if k in vis:return Er('#CIRC!')
cell=c['cells'].get(k)
if not cell:return Z()
if cell[0]=='v':return cell[1]
vis.add(k)
r=ev(cell[1],c,vis)
vis.discard(k)
c['computed'][k]=r
return r
for id in sorted(os.listdir(I)):
cells=pw(open(os.path.join(I,id,'workbook.txt')).read())
c={'cells':cells,'computed':{},'visiting':set()}
res=[]
for k,cell in cells.items():
 if cell[0]!='f':continue
 v=ev(cell[1],c)
 res.append(f"{k}	{fv(v)}")
os.makedirs(os.path.join(O,id),exist_ok=True)
open(os.path.join(O,id,'values.txt'),'w').write('
'.join(res)+('
' if res else ''))
print('done')