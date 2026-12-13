-- Value model used by the generated card modules. No eval, host APIs or
-- executable data are accepted by the dispatcher.
local kind, concat, unpack = type, table.concat, table.unpack
local ARRAY, OBJECT, SP, SET, MAP, ORDER, UNDEF = {}, {}, {}, {}, {}, {}, {}
local builtins=setmetatable({},{__mode='k'})
NULL, SPREAD, Modules = {}, {}, {}
local function missing(x) return x==nil or x==NULL end
local function box(x) if x==nil then return UNDEF end return x end
local function unbox(x) if x~=UNDEF then return x end return nil end
function discard() end
function truth(x) return not (x==false or x==nil or x==NULL or x==0 or x=='' or x~=x) end
function both(x,f) if truth(x) then return f() end return x end
function either(x,f) if truth(x) then return x end return f() end
function coalesce(x,f) if missing(x) then return f() end return x end
function fallback(x,f) if x==nil then return f() end return x end
function choose(x,y,n) if truth(x) then return y() end return n() end
function typeof(x)
  if x==nil then return 'undefined' end
  if kind(x)=='table' then return 'object' end
  return kind(x)
end
function str(x)
  if x==nil then return 'undefined' end
  if x==NULL then return 'null' end
  if kind(x)=='table' then
    if getmetatable(x)==ARRAY then return get(x,'join')(',') end
    return '[object Object]'
  end
  if kind(x)=='number' and math.tointeger(x) then return tostring(math.tointeger(x)) end
  return tostring(x)
end
function plus(a,b)
  if kind(a)=='string' or kind(b)=='string' then return str(a)..str(b) end
  return _Number(a)+_Number(b)
end
local function convert(a,b)
  if kind(a)=='string' and kind(b)=='string' then return a,b end
  return _Number(a),_Number(b)
end
function lt(a,b) a,b=convert(a,b);return a<b end
function le(a,b) a,b=convert(a,b);return a<=b end
function gt(a,b) return lt(b,a) end
function ge(a,b) return le(b,a) end
function _Error(message) return object('message',message) end
function caught(x) if kind(x)=='table' then return x end return _Error(tostring(x)) end
function instanceof(x,t) return t==_Error and kind(x)=='table' and x.message~=nil end
function bitop(a,op,b)
  local x={['&']=a&b,['|']=a|b,['^']=a~b,['>>>']=(a&0xffffffff)>>(b&31),['>>']=a>>(b&31),['<<']=a<<(b&31)}
  local v=x[op]&0xffffffff
  if op~='>>>' and v>=0x80000000 then return v-0x100000000 end
  return v
end

-- A distinct sentinel keeps null/undefined slots in fixed-size game zones.
-- An insertion-order list makes player order and tied triggers deterministic.
local function isArray(x) return getmetatable(x)==ARRAY end
local function keys(x)
  if isArray(x) then
    local a=array()
    for i=1,#x do a[i]=tostring(i-1) end
    return a
  end
  return x[ORDER] or {}
end
function owns(x,k)
  if missing(x) then return false end
  if isArray(x) then return x[tonumber(k)+1]~=nil end
  return x[str(k)]~=nil
end
function put(x,k,v)
  if kind(x)=='function' then
    if not builtins[x] then builtins[x]={} end
    builtins[x][k]=v
    return v
  end
  if missing(x) then error('invalid assignment to '..str(k)) end
  if isArray(x) then
    if k=='length' then
      assert(v>=0 and v<=100000 and v%1==0,'invalid array length')
      for i=#x,v+1,-1 do x[i]=nil end
      for i=#x+1,v do x[i]=UNDEF end
    elseif not tonumber(k) then
      x[k]=box(v) -- e.g. declaredModeId on a target array
    else
      local index=tonumber(k)+1
      assert(index<=100000 and index%1==0,'invalid array index')
      for i=#x+1,index-1 do x[i]=UNDEF end
      x[index]=box(v)
    end
  else
    k=str(k)
    if x[k]==nil and x[ORDER] then
      local order=x[ORDER]
      local n=tonumber(k)
      if n and n>=0 and n<4294967295 and tostring(n)==k then
        local i=1
        while i<=#order and tonumber(order[i]) and tonumber(order[i])<n do i=i+1 end
        table.insert(order,i,k)
      else order[#order+1]=k end
    end
    x[k]=box(v)
  end
  return v
end
function removeKey(x,k)
  if isArray(x) then put(x,k,nil)
  elseif not missing(x) and x[str(k)]~=nil then
    k=str(k)
    x[k]=nil
    if x[ORDER] then
      for i,v in ipairs(x[ORDER]) do if v==k then table.remove(x[ORDER],i);break end end
    end
  end
  return true
end
local function copy(to,from)
  if kind(from)=='table' and from~=NULL then
    for _,k in ipairs(keys(from)) do put(to,k,get(from,k)) end
  end
  return to
end
function object(...)
  local o=setmetatable({[ORDER]={}},OBJECT)
  local args=table.pack(...)
  for i=1,args.n,2 do
    local k,v=args[i],args[i+1]
    if k==SPREAD then copy(o,v) else put(o,k,v) end
  end
  return o
end
function spread(x) return setmetatable({x},SP) end
function array(...)
  local a=setmetatable({},ARRAY)
  for i=1,select('#',...) do
    local v=select(i,...)
    if getmetatable(v)==SP then
      for _,x in iterate(v[1]) do a[#a+1]=box(x) end
    else a[#a+1]=box(v) end
  end
  return a
end
function invoke(f,a)
  local args={}
  for i=1,#a do args[i]=unbox(a[i]) end
  return f(unpack(args,1,#a))
end
function iterate(a)
  if getmetatable(a)==SET or getmetatable(a)==MAP then a=a.items end
  assert(isArray(a),'not iterable')
  local i=0
  return function()
    i=i+1
    if i<=#a then return i,unbox(a[i]) end
  end
end
local arrays, strings, maps={},{},{}
function maybe(x,fn)
  if missing(x) then return nil end
  return get(x,fn())
end
function optcall(f,fn) if missing(f) then return nil end return (fn(f)) end
function get(x,k)
  if missing(x) then error('cannot read '..str(k)..' of '..str(x),2) end
  local f
  if kind(x)=='string' then
    if k=='length' then return utf8.len(x) end
    if tonumber(k) then return strings.slice(x,tonumber(k),tonumber(k)+1) end
    f=strings[k]
  elseif kind(x)=='number' then
    if k=='toString' then return function(base)
      if not base or base==10 then return str(x) end
      assert(base==36 and x>=0,'unsupported number formatting')
      local digits='0123456789abcdefghijklmnopqrstuvwxyz'
      local v=math.floor(x)
      local s=''
      repeat local i=v%36+1; s=digits:sub(i,i)..s;v=v//36 until v==0
      v=x%1
      if v>0 then
        s=s..'.'
        for _=1,14 do
          v=v*36
          local i=math.floor(v)+1
          s=s..digits:sub(i,i); v=v%1
          if v==0 then break end
        end
      end
      return s
    end end
  elseif kind(x)=='function' then
    if builtins[x] then return builtins[x][k] end
  elseif kind(x)=='table' then
    local t=getmetatable(x)
    if t==ARRAY then
      if k=='length' then return #x end
      if tonumber(k) then return unbox(x[tonumber(k)+1]) end
      if x[k]~=nil then return unbox(x[k]) end
      f=arrays[k]
    elseif t==SET or t==MAP then
      if k=='size' then return #x.items end
      f=maps[k]
    elseif k=='hasOwnProperty' then return function(key) return owns(x,key) end
    else return unbox(x[str(k)]) end
  end
  if f then return function(...) return f(x,...) end end
  return nil
end

function arrays.push(a,...)
  for i=1,select('#',...) do a[#a+1]=box(select(i,...)) end
  return #a
end
function arrays.unshift(a,...)
  for i=select('#',...),1,-1 do table.insert(a,1,box(select(i,...))) end
  return #a
end
function arrays.pop(a) if #a>0 then return unbox(table.remove(a)) end end
function arrays.shift(a) if #a>0 then return unbox(table.remove(a,1)) end end
local function bound(i,len,d)
  if i==nil then return d end
  if i<0 then return math.max(len+i,0) end
  return math.min(i,len)
end
function arrays.slice(a,b,e)
  local r=array()
  for i=bound(b,#a,0)+1,bound(e,#a,#a) do r[#r+1]=a[i] end
  return r
end
function arrays.fill(a,v,b,e)
  for i=bound(b,#a,0)+1,bound(e,#a,#a) do a[i]=box(v) end
  return a
end
function arrays.splice(a,b,n,...)
  b=bound(b,#a,0)+1
  local r=array()
  for i=1,math.min(n or #a,#a-b+1) do r[i]=table.remove(a,b) end
  for i=select('#',...),1,-1 do table.insert(a,b,box(select(i,...))) end
  return r
end
function arrays.concat(a,...)
  local r=arrays.slice(a)
  for i=1,select('#',...) do
    local v=select(i,...)
    if isArray(v) then for _,item in ipairs(v) do r[#r+1]=item end
    else r[#r+1]=box(v) end
  end
  return r
end
function arrays.reverse(a)
  for i=1,#a//2 do a[i],a[#a-i+1]=a[#a-i+1],a[i] end
  return a
end
function arrays.indexOf(a,x,b)
  for i=bound(b,#a,0)+1,#a do if a[i]==box(x) then return i-1 end end
  return -1
end
function arrays.includes(a,x,b) return arrays.indexOf(a,x,b)~=-1 end
function arrays.forEach(a,f)
  for i=1,#a do if a[i]~=nil then f(unbox(a[i]),i-1,a) end end
end
function arrays.map(a,f)
  local r=array()
  for i=1,#a do r[i]=box(f(unbox(a[i]),i-1,a)) end
  return r
end
function arrays.flatMap(a,f)
  local r=array()
  for i=1,#a do
    local v=f(unbox(a[i]),i-1,a)
    if isArray(v) then for _,e in ipairs(v) do r[#r+1]=e end
    else r[#r+1]=box(v) end
  end
  return r
end
function arrays.filter(a,f)
  local r=array()
  for i=1,#a do
    local v=a[i]
    if v~=nil and truth(f(unbox(v),i-1,a)) then r[#r+1]=v end
  end
  return r
end
function arrays.findIndex(a,f)
  for i=1,#a do if truth(f(unbox(a[i]),i-1,a)) then return i-1 end end
  return -1
end
function arrays.find(a,f)
  local i=arrays.findIndex(a,f)
  if i>=0 then return unbox(a[i+1]) end
  return nil
end
function arrays.some(a,f) return arrays.findIndex(a,f)~=-1 end
function arrays.every(a,f)
  for i=1,#a do if not truth(f(unbox(a[i]),i-1,a)) then return false end end
  return true
end
function arrays.reduce(a,f,...)
  local v=...
  local i=1
  if select('#',...)==0 then i=2;v=unbox(a[1]) end
  for j=i,#a do v=f(v,unbox(a[j]),j-1,a) end
  return v
end
function arrays.join(a,sep)
  local b={}
  for i,v in ipairs(a) do b[i]=missing(unbox(v)) and '' or str(v) end
  return concat(b,sep or ',')
end
function arrays.sort(a,compare)
  -- Small lists use the same natural-run detection and binary insertion
  -- order as the reference engine. In particular, recovery of a random
  -- grave card consumes one random sample per comparison.
  if compare and #a>=2 and #a<64 then
    local function less(x,y) return compare(unbox(x),unbox(y))<0 end
    local descending=less(a[2],a[1])
    local last=2
    while last<#a and less(a[last+1],a[last])==descending do last=last+1 end
    if descending then
      for i=1,last//2 do a[i],a[last-i+1]=a[last-i+1],a[i] end
    end
    for i=last+1,#a do
      local x=a[i]
      local l,r=1,i
      while l<r do
        local m=(l+r)//2
        if less(x,a[m]) then r=m else l=m+1 end
      end
      for j=i,l+1,-1 do a[j]=a[j-1] end
      a[l]=x
    end
    return a
  end
  -- Lua's sort is unstable. Source position resolves equal priorities.
  local order={}
  for i=1,#a do order[i]=i end
  table.sort(order,function(i,j)
    if compare then
      local n=compare(unbox(a[i]),unbox(a[j]))
      if n and n~=0 and n==n then return n<0 end
    elseif str(a[i])~=str(a[j]) then return str(a[i])<str(a[j]) end
    return i<j
  end)
  local copy={}
  for i,j in ipairs(order) do copy[i]=a[j] end
  for i=1,#a do a[i]=copy[i] end
  return a
end
function arrays.entries(a) return arrays.map(a,function(v,i) return array(i,v) end) end
function arrays.at(a,i) if i<0 then i=i+#a end return unbox(a[i+1]) end

function _Set(a)
  local x=setmetatable({items=array(),values={}},SET)
  if not missing(a) then for _,v in iterate(a) do maps.add(x,v) end end
  return x
end
function _Map(a)
  local x=setmetatable({items=array(),values={}},MAP)
  if not missing(a) then for _,v in iterate(a) do maps.set(x,v[1],v[2]) end end
  return x
end
function maps.add(x,v)
  if not x.values[box(v)] then x.items[#x.items+1]=box(v); x.values[box(v)]=true end
  return x
end
function maps.set(x,k,v)
  local pair=x.values[box(k)]
  if pair then pair[2]=box(v)
  else pair=array(k,v); x.values[box(k)]=pair; x.items[#x.items+1]=pair end
  return x
end
function maps.has(x,k) return x.values[box(k)]~=nil end
function maps.get(x,k)
  local pair=x.values[box(k)]
  if pair then return unbox(pair[2]) end
  return nil
end
function maps.entries(x) return x.items end
function maps.keys(x) return arrays.map(x.items,function(p) return unbox(p[1]) end) end
function maps.values(x) return arrays.map(x.items,function(p) return unbox(p[2]) end) end
function maps.forEach(x,f)
  for _,p in ipairs(x.items) do
    if getmetatable(x)==SET then f(unbox(p),unbox(p),x) else f(unbox(p[2]),unbox(p[1]),x) end
  end
end
function _Array(n)
  local a=array()
  if n then put(a,'length',n) end
  return a
end
builtins[_Array]={isArray=isArray,from=function(a,fn)
  local r=array()
  if getmetatable(a)==OBJECT then put(r,'length',get(a,'length') or 0)
  else for i,v in iterate(a) do r[i]=box(v) end end
  if fn then return arrays.map(r,fn) end
  return r
end}
_Object={
  keys=function(x) return arrays.slice(keys(x)) end,
  values=function(x) return arrays.map(keys(x),function(k) return get(x,k) end) end,
  entries=function(x) return arrays.map(keys(x),function(k) return array(k,get(x,k)) end) end,
  assign=copy
}
function _Number(x)
  if x==true then return 1 end
  if x==false or x==NULL or x=='' then return 0 end
  return tonumber(x) or 0/0
end
builtins[_Number]={MAX_SAFE_INTEGER=9007199254740991,POSITIVE_INFINITY=math.huge,
  isFinite=function(x) return kind(x)=='number' and math.abs(x)<math.huge end,
  isInteger=function(x) return kind(x)=='number' and x%1==0 end}
_Boolean=truth
_String=str
builtins[_String]={fromCharCode=utf8.char}
function strings.includes(s,v) return s:find(str(v),1,true)~=nil end
function strings.startsWith(s,v) return s:sub(1,#v)==v end
function strings.endsWith(s,v) return v=='' or s:sub(-#v)==v end
function strings.slice(s,b,e)
  local len=utf8.len(s)
  local first,last=bound(b,len,0),bound(e,len,len)
  if first>=last then return '' end
  return s:sub(utf8.offset(s,first+1),utf8.offset(s,last+1)-1)
end
function strings.substring(s,b,e)
  b=math.max(0,b or 0);e=math.max(0,e or utf8.len(s))
  return strings.slice(s,math.min(b,e),math.max(b,e))
end
strings.toUpperCase=string.upper
strings.toLowerCase=string.lower
function strings.trim(s) return s:match('^%s*(.-)%s*$') end
function strings.localeCompare(s,v)
  if s==v then return 0 end
  if NameRank[s] and NameRank[v] then return NameRank[s]-NameRank[v] end
  return s<v and -1 or 1
end
function strings.replace(s,p,repl)
  if p.raw=='/-/g' then return (s:gsub('%-',repl)) end
  if p.raw=='/_/g' then return (s:gsub('_',repl)) end
  error('unrecognized substitution')
end
function strings.match(s,p)
  assert(p.raw:find('财富',1,true),'unrecognized match')
  local n=s:match('财富%s*(%d+)%s*（') or s:match('财富%s*(%d+)%s*%(') or s:match('财富%s*(%d+)%s*$')
    or s:match('璐㈠瘜%s*(%d+)')
  if n then return array(n,n) end
  return NULL
end
function pattern(raw)
  return {raw=raw,test=function(s)
    local p,flags=raw:match('^/(.*)/(%a*)$')
    if flags:find('i') then s=s:lower();p=p:lower() end
    if p=='^.+_awaken$' then return s:find('.+_awaken$')~=nil end
    if p=='^.+_(soul_devour|souldevour)_power$' then return s:find('.+_soul_?devour_power$')~=nil end
    for text in p:gmatch('[^|]+') do if strings.includes(s,text) then return true end end
    return false
  end}
end

local rng,serial=1,0
function seed(n) rng=math.tointeger(n) or 1; if rng==0 then rng=1 end; serial=0 end
local function random()
  rng=(rng~(rng<<13))&0xffffffff
  rng=rng~(rng>>17)
  rng=(rng~(rng<<5))&0xffffffff
  return rng/4294967296
end
_globalThis={__getRng=function() return rng end,__setRng=function(n) rng=n end}
function _globalThis.__clone(x)
  local visited={}
  local function copyValue(v)
    if kind(v)~='table' or v==UNDEF or v==NULL then return v end
    if visited[v] then return visited[v] end
    local r=setmetatable({},getmetatable(v))
    visited[v]=r
    for k,entry in pairs(v) do r[k]=copyValue(entry) end
    return r
  end
  return copyValue(x)
end
_crypto={randomUUID=function() serial=serial+1; return 'local-'..serial end}
_Math={max=math.max,min=math.min,abs=math.abs,floor=math.floor,ceil=math.ceil,random=random,
  round=function(x) return math.floor(x+0.5) end}
_Date={now=function() return 1700000000000 end}
_Promise={race=function(a) return unbox(a[1]) end,resolve=function(v) return v end}
_process={env={}}
_console={log=discard,error=discard,warn=discard}
_Infinity=math.huge
Modules['server/card_loader']={SERVER_CARD_LIBRARY=object()}
function register(m)
  local c=m.default
  local variants=array()
  local rarities=c.availableRarities
  if not rarities or #rarities==0 then rarities=array(c.rarity) end
  for _,rarity in ipairs(rarities) do
    arrays.push(variants,object(SPREAD,c,'rarity',rarity,'uniqueId',c.id..':'..rarity))
  end
  local lib=Modules['server/card_loader'].SERVER_CARD_LIBRARY
  for _,v in ipairs(Modules['src/lib/cardAdjustments'].expandAdjustedCardVariants(variants,m.createAdjustedCards)) do
    assert(not lib[v.uniqueId],'duplicate printing')
    put(lib,v.uniqueId,v)
    if not lib[v.id] then put(lib,v.id,v) end
  end
end
