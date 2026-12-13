-- These are private C++ worker entry points, never additional client opcodes.
-- The host still gives each action and each projection its own Lua budget.
function commitPublic(input)
  local r=_JSON.parse(input)
  if type(r)~='table' then return false end
  if r.op=='start' then
    if r.auto~=false or r.practice~=nil then return false end
  elseif r.op~='act' then return false end
  if enablePublicValues then enablePublicValues() end
  local result
  if publicAction then result=publicAction(route,r) else result=route(r) end
  return result.error==''
end

function projectPublic(seat)
  local view=route(object('op','project','seat',seat))
  if publicEncode then return publicEncode(view) end
  return _JSON.stringify(view)
end
