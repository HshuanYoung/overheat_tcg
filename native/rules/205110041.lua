-- 逃脱 (BT01). An empty defender slot does not count as a participating unit.
local function escape(attacking, defending)
    if attacking or defending then return "InterruptBattle" end
    return "Unavailable"
end
