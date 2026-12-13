-- Data-only JSON codec. An untrusted save must never be evaluated as Lua.
local escape={['"']='\\"',['\\']='\\\\',['\n']='\\n',['\r']='\\r',['\t']='\\t'}
local unescape={['"']='"',['\\']='\\',['/']='/',n='\n',r='\r',t='\t',f='\f',b='\b'}
local function quote(s)
  return '"'..s:gsub('[%z\1-\31"\\]',function(c)
    return escape[c] or string.format('\\u%04x',c:byte())
  end)..'"'
end
local function stringify(x)
  local seen={}
  local function write(v,depth)
    if depth>90 or seen[v] then error('invalid JSON nesting') end
    if v==nil or v==NULL or v==UNDEF then return 'null' end
    local t=kind(v)
    if t=='number' then if math.abs(v)<math.huge then return str(v) end return 'null' end
    if t=='string' then return quote(v) end
    if t=='boolean' then return tostring(v) end
    if t=='function' then return 'null' end
    seen[v]=true
    local parts={}
    if isArray(v) then
      for i,e in ipairs(v) do parts[i]=write(e,depth+1) end
      seen[v]=nil
      return '['..concat(parts,',')..']'
    end
    for _,k in ipairs(keys(v)) do
      local e=v[k]
      if e~=UNDEF and e~=nil and kind(e)~='function' then
        parts[#parts+1]=quote(k)..':'..write(e,depth+1)
      end
    end
    seen[v]=nil
    return '{'..concat(parts,',')..'}'
  end
  return write(x,0)
end
local function parse(s)
  local i=1
  local function skip()
    i=s:find('[^ \r\n\t]',i) or #s+1
    return s:sub(i,i)
  end
  local function unicode()
    local hex=s:sub(i,i+3)
    assert(hex:match('^%x%x%x%x$'),'invalid escape')
    i=i+4
    return tonumber(hex,16)
  end
  local function text()
    local parts={}
    i=i+1
    while true do
      local j=assert(s:find('["\\%z\1-\31]',i),'unterminated string')
      local part=s:sub(i,j-1)
      if s:byte(j)==34 then
        i=j+1
        if #parts==0 then return part end
        parts[#parts+1]=part
        return concat(parts)
      end
      assert(s:byte(j)==92,'control character')
      local c=s:sub(j+1,j+1)
      i=j+2
      parts[#parts+1]=part
      if c=='u' then
        local code=unicode()
        if code>=0xd800 and code<0xdc00 then
          assert(s:sub(i,i+1)=='\\u','missing surrogate'); i=i+2
          local lo=unicode()
          assert(lo>=0xdc00 and lo<0xe000,'invalid surrogate')
          code=0x10000+(code-0xd800)*0x400+lo-0xdc00
        end
        assert(code<0xd800 or code>=0xe000,'invalid surrogate')
        parts[#parts+1]=utf8.char(code)
      else parts[#parts+1]=assert(unescape[c],'invalid escape') end
    end
  end
  local function value(depth)
    assert(depth<90,'JSON depth exceeded')
    local c=skip()
    if c=='"' then return text() end
    if c=='{' or c=='[' then
      local isObject=c=='{'
      local v=isObject and object() or array()
      local stop=isObject and '}' or ']'
      i=i+1
      if skip()==stop then i=i+1;return v end
      repeat
        if isObject then
          assert(skip()=='"','key expected')
          local k=text()
          assert(skip()==':','colon expected')
          i=i+1
          put(v,k,value(depth+1))
        else v[#v+1]=value(depth+1) end
        local nextChar=skip()
        i=i+1
        if nextChar==stop then return v end
        assert(nextChar==',','comma expected')
      until false
    end
    if s:sub(i,i+3)=='null' then i=i+4;return NULL end
    if s:sub(i,i+3)=='true' then i=i+4;return true end
    if s:sub(i,i+4)=='false' then i=i+5;return false end
    local token=s:match('^%-?%d+%.?%d*[eE]?[+-]?%d*',i)
    local n=token and tonumber(token)
    assert(n and not token:match('^%-?0%d') and not token:match('%.[eE]') and token:sub(-1)~='.' and math.abs(n)<math.huge,'invalid number')
    i=i+#token
    return n
  end
  local v=value(0)
  assert(skip()=='','trailing characters')
  return v
end
_JSON={parse=parse,stringify=stringify}
