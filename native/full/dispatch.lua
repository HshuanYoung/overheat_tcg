-- The offline player never selects a draw, schedules server timers or
-- delegates a decision to an external bot.
local web=Modules['server/ServerGameService'].ServerGameService
web.chooseHardAiDrawCard=function() return nil end
web.shouldSkipVisualDelay=function() return true end
web.getVisualDelayMs=function() return 0 end

local function route(r)
  local tests=Modules['native/full/probe']
  if r.op=='inventory' and tests and tests.probe then
    local result=object('version',PACK_VERSION,'printings',object())
    local cards=Modules['server/card_loader'].SERVER_CARD_LIBRARY
    for _,ref in ipairs(_Object.keys(cards)) do
      local card=cards[ref]
      if card.uniqueId==ref then
        local effects=array()
        for i,e in ipairs(card.effects) do
          local hooks=array()
          for _,key in ipairs(_Object.keys(e)) do
            if type(e[key])=='function' then hooks[#hooks+1]=key end
          end
          table.sort(hooks)
          effects[i]=object('id',e.id,'type',e.type,'callbacks',hooks)
        end
        put(result.printings,ref,effects)
      end
    end
    return result
  end
  if r.op=='probe' and tests and tests.probe then
    seed(r.seed or 1)
    return tests.probe(r)
  end
  local previous=_globalThis.__getRng()
  if r.op=='start' then seed(r.seed or 1) end
  if r.op=='resume' or r.op=='restore' then
    if not r.save or r.save.packVersion~=PACK_VERSION then
      return object('error','存档与当前卡牌规则版本不符')
    end
  end
  local result=Modules['native/full/driver'].dispatch(r)
  if truth(result.error) then _globalThis.__setRng(previous) end
  if r.op=='save' and result.save then put(result.save,'packVersion',PACK_VERSION) end
  return result
end

function dispatch(input)
  local r=_JSON.parse(input)
  if type(r)~='table' or type(r.op)~='string' then error('无效的对局请求') end
  return _JSON.stringify(route(r))
end
