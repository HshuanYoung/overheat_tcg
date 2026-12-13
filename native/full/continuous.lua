-- Compiler specialization for the two all-zone passes. Only use raw fields
-- on ordinary records. No card, stat, table or decision survives the call.
function noContinuousData(c, game)
  if getmetatable(c)~=OBJECT or getmetatable(game)~=OBJECT or kind(game.turnCount)~='number' then
    return false
  end
  local d=unbox(c.data)
  if missing(d) then return true end
  if getmetatable(d)~=OBJECT then return false end
  -- Zone changes leave provenance on otherwise ordinary cards. Neither
  -- pinned callback nor isFullEffectSilenced reads or deletes these keys.
  local keys=d[ORDER]
  if #keys>2 then return false end
  for i=1,#keys do
    if keys[i]~='lastMovedFromZone' and keys[i]~='lastMovedToZone' then return false end
  end
  return true
end

-- Leave all exceptional cases to the original callback, without having
-- modified anything. A missing property and an own property containing
-- undefined differ for deletes and enumeration.
function resetOrdinaryCard(c, game)
  if not noContinuousData(c,game)
    or c.battleForbiddenByEffect~=nil or c.cannotBeAttackTargetByEffect~=nil
    or c.cannotBeEffectTargetByEffect~=nil or c.battleImmuneByEffect~=nil
    or c.__lockPowerToBaseSourceName~=nil or getmetatable(c.baseColorReq)~=OBJECT
    or truth(unbox(c.temporaryPowerBuff)) or truth(unbox(c.temporaryDamageBuff)) or c.temporaryRush
    or c.temporaryAnnihilation or c.temporaryHeroic or c.temporaryCanAttackAny
    or unbox(c.temporaryCanActivateEffect)~=nil or unbox(c.temporaryImmuneToUnitEffects)~=nil
    or c.nextEffectProtection or (c.cardlocation=='ITEM' and c.isExhausted)
    or kind(c.gamecardId)~='string' then return false end
  local details,markers=unbox(c.temporaryBuffDetails),unbox(c.declaredTargetMarkers)
  if not missing(details) and (getmetatable(details)~=OBJECT or details.power~=nil) then return false end
  if not missing(markers) and (not isArray(markers) or #markers>0) then return false end
  local battle=game.battleState
  if not missing(unbox(battle)) and
    (getmetatable(battle)~=OBJECT or battle.forcedGuardTargetId==c.gamecardId) then return false end
  local effects=unbox(c.effects)
  if not missing(effects) then
    if not isArray(effects) then return false end
    for i=1,#effects do
      local e=effects[i]
      if getmetatable(e)~=OBJECT or e.grantedByEquipSourceId then return false end
    end
  end

  -- Verify the ordinary case is already at its base values. If an effect
  -- changed a value, let the generic path do JS conversions and restore it.
  local power,damage=unbox(c.basePower),unbox(c.baseDamage)
  if (power~=nil and (kind(power)~='number' or c.power~=power))
    or (damage~=nil and (kind(damage)~='number' or c.damage~=damage)) then return false end
  local rush,annihilation,heroic=unbox(c.baseIsrush),unbox(c.baseAnnihilation),unbox(c.baseHeroic)
  if (rush~=nil and (kind(rush)~='boolean' or c.isrush~=rush))
    or (annihilation~=nil and (kind(annihilation)~='boolean' or c.isAnnihilation~=annihilation))
    or (heroic~=nil and (kind(heroic)~='boolean' or c.isHeroic~=heroic))
    or (unbox(c.baseCanAttack)~=nil and c.canAttack~=c.baseCanAttack)
    or (unbox(c.baseGodMark)~=nil and c.godMark~=c.baseGodMark)
    or (unbox(c.baseAcValue)~=nil and c.acValue~=c.baseAcValue)
    or (unbox(c.baseShenyi)~=nil and c.isShenyi~=c.baseShenyi) then return false end
  local activate,immune=unbox(c.baseCanActivateEffect),unbox(c.baseIsImmuneToUnitEffects)
  if activate==nil then activate=true end
  if missing(immune) then immune=false end
  if c.canActivateEffect~=activate or c.isImmuneToUnitEffects~=immune
    or c.colorReq==nil or c.influencingEffects==nil then return false end

  -- Always create new objects, even for an empty list or cost. Other effects
  -- can still hold references to the previous ones. Both fields already exist.
  c.colorReq=object(SPREAD,c.baseColorReq)
  c.influencingEffects=array()
  return true
end
