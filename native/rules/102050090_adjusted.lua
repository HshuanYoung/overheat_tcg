-- Adjusted Celia, goddess entry only. Include the new unit when choosing buffs.
local function celia(step)
    if step == 0 then return "ChooseCelia", 1, 1 end
    if step == 1 then return "PayOne", 1, 1 end
    if step == 2 then return "EnterCelia", 0, 0 end
    if step == 3 then return "BuffTargets", 0, 2 end
    return "Done", 0, 0
end
