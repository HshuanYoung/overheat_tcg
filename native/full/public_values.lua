-- Specialize the common JS record operations on opted-in server VMs.
-- Existing fields keep their insertion order. New numeric keys, arrays,
-- builtins, computed keys and conversions go through the general setter.
local function appendField(record,order,key,value)
  order[#order+1]=key
  if value==nil then value=UNDEF end
  record[key]=value
end
local function ordinary(key)
  if kind(key)~='string' then return false end
  local first=string.byte(key)
  return not first or first<48 or first>57
end
local generalPut=put
local function fastPut(record,key,value)
  if kind(record)=='table' and record[ORDER] and kind(key)=='string' then
    if record[key]~=nil then
      record[key]=box(value)
      return value
    elseif ordinary(key) then
      appendField(record,record[ORDER],key,value)
      return value
    end
  end
  return generalPut(record,key,value)
end
local function fastObject(...)
  local order={}
  local record=setmetatable({[ORDER]=order},OBJECT)
  local args={...}
  for i=1,select('#',...),2 do
    local key,value=args[i],args[i+1]
    if key==SPREAD then
      copy(record,value)
    elseif ordinary(key) and record[key]==nil then
      appendField(record,order,key,value)
    else
      fastPut(record,key,value)
    end
  end
  return record
end
function enablePublicValues()
  put,object=fastPut,fastObject
end

-- Card records repeat the same keys many times. Memoize the canonical
-- quoting function just for this view, with no cross-seat cache.
function publicEncode(view)
  local original,cache=quote,{}
  quote=function(value)
    local encoded=cache[value]
    if not encoded then
      encoded=original(value)
      cache[value]=encoded
    end
    return encoded
  end
  local ok,encoded=pcall(stringify,view)
  quote=original
  if not ok then error(encoded,0) end
  return encoded
end
