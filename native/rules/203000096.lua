-- White Beast's Ambush. The engine binds the chosen grave instance before costs.
local function ambush(step)
    if step == 0 then return "PickChimera", 1, 1 end
    if step == 1 then return "DiscardGreen", 1, 1 end
    if step == 2 then return "PayFour", 0, 0 end
    if step == 3 then return "Counter", 0, 0 end
    if step == 4 then return "Revive", 0, 0 end
    return "Done", 0, 0
end
