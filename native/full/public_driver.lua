-- Pinned to driver.ts. The private response to start/act is discarded by
-- public rooms. The only observable writes in view() are numberFor calls.
-- Follow publicView -> board -> zoneCards in exactly the original order,
-- including an unredacted counter stack. Project each seat separately later.
local function commitOnly(s,m)
  local g=s.game
  local function visit(cards)
    for i=1,#cards do
      local c=cards[i]
      if type(c)=='table' and c.gamecardId then _numberFor(s,get(c,'gamecardId')) end
    end
  end
  for _,item in ipairs(g.counterStack) do
    local c=get(item,'card')
    if truth(c) then _numberFor(s,get(c,'gamecardId')) end
  end
  local viewer=s.auto and 0 or m.actor
  for side=0,1 do
    local p=g.players[_seats[side+1]]
    if viewer==side and m.step~='order' then visit(p.hand) end
    visit(p.unitZone)
    visit(p.itemZone)
    visit(p.erosionFront)
    visit(p.grave)
    visit(p.exile)
  end
  local battle=get(g,'battleState')
  if truth(battle) then
    local attackers=get(battle,'attackers')
    if truth(attackers) then
      for i=1,#attackers do _numberFor(s,get(attackers,i-1)) end
    end
    _numberFor(s,get(battle,'defender'))
  end
  return object('error','')
end

-- Each VM is exclusive to a single room worker. Only replace the final
-- response builder within this protected call. Auto-pass decisions, menu
-- checks, RNG restoration and all projections keep their original code.
function publicAction(route,request)
  local original=_view
  _view=commitOnly
  local ok,result=pcall(route,request)
  _view=original
  if not ok then error(result,0) end
  return result
end
