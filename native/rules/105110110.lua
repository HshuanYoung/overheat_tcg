-- Apprentice, after accepting the trigger. Inspection is private to its owner.
local function apprentice(step, remaining)
    if step == 0 then return "RevealTop", 0, 0 end
    if step == 1 then return "PickItem", 0, 1 end
    if step == 2 and remaining > 1 then return "OrderTop", remaining, remaining end
    return "Done", 0, 0
end
