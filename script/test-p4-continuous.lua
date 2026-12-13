-- Differential tests against --reference output from the same TypeScript.
-- Run through test-p4-continuous.mjs so the production packs stay untouched.
local candidate = Modules["src/services/EventEngine"].EventEngine
local original = assert(referenceEngine)
assert(candidate ~= original)
local clone = _globalThis.__clone
local arrayTag, objectTag = getmetatable(array()), getmetatable(object())
local function expect(ok, message)
  if not ok then error(message, 2) end
end

-- JSON alone loses own undefined properties, insertion order when re-parsed,
-- and aliases. Keep those observable differences in the comparison, too.
local function shape(root)
  local seen, count = {}, 0
  local function visit(x)
    if x == NULL then return 'null' end
    if type(x) ~= 'table' then return type(x)..':'..string.format('%q',tostring(x)) end
    if seen[x] then return '@'..seen[x] end
    count = count + 1
    seen[x] = count
    local tag = getmetatable(x)
    assert(tag == arrayTag or tag == objectTag, 'unexpected fixture type')
    local out = {tag == arrayTag and 'array' or 'object'}
    for _,key in ipairs(_Object.keys(x)) do
      out[#out+1] = string.format('%q',key)..'='..visit(get(x,key))
    end
    return '{'..table.concat(out,',')..'}'
  end
  return visit(root)
end

local function player(uid)
  return object('uid',uid, 'deck',array(), 'hand',array(), 'grave',array(),
    'exile',array(), 'unitZone',array(NULL,NULL), 'itemZone',array(NULL),
    'erosionFront',array(), 'erosionBack',array(), 'playZone',array(),
    'effectDamageModifier',9)
end
local function fixture(zone,location)
  local a,b = player('A'),player('B')
  local g = object('players',object('A',a,'B',b), 'turnCount',5, 'logs',array())
  local c = object('gamecardId','own-1', 'cardlocation',location or 'DECK',
    'type',location=='ITEM' and 'ITEM' or 'UNIT', 'fullName','example',
    'basePower',2000,'power',2000, 'baseDamage',1,'damage',1,
    'baseIsrush',false,'isrush',false, 'baseHeroic',false,'isHeroic',false,
    'baseAnnihilation',false,'isAnnihilation',false, 'baseShenyi',false,'isShenyi',false,
    'baseGodMark',false,'godMark',false, 'baseAcValue',2,'acValue',2,
    'baseCanAttack',true,'canAttack',true, 'canActivateEffect',true,
    'isImmuneToUnitEffects',false, 'effects',array(),
    'baseColorReq',object('BLUE',1,'RED',nil), 'colorReq',object('GREEN',2),
    'influencingEffects',array(object('description','stale')))
  get(a[zone or 'deck'],'push')(c)
  return g,c
end

-- Observe the real guards only; the compiled callback decides what to do.
-- A rejected reset must leave the record untouched for the original callback.
local reset, empty = assert(resetOrdinaryCard), assert(noContinuousData)
local subject, label, route, testingReset
local counts = {total=0, fastReset=0, skipDescription=0}
function resetOrdinaryCard(c,g)
  if c ~= subject then return reset(c,g) end
  local before, cost, effects, data = shape(g),c.colorReq,c.influencingEffects,c.data
  testingReset = true
  local ok = reset(c,g)
  testingReset = false
  expect(route[1]==nil,label..': repeated reset')
  route[1] = ok
  if not ok then
    expect(shape(g)==before and cost==c.colorReq and effects==c.influencingEffects and data==c.data,
      label..': fallback received changed input')
  end
  return ok
end
function noContinuousData(c,g)
  local ok = empty(c,g)
  if c == subject and not testingReset then
    expect(route[2]==nil,label..': repeated description')
    route[2] = ok
  end
  return ok
end
local shortcuts = {true,true}
local resetFallback = {false,true}
local bothFallback = {false,false}
local function exercise(name,g,c,expected,verify)
  local reference = clone(g)
  local oldCost, oldList = get(c,'colorReq'),get(c,'influencingEffects')
  local costContents, listContents = shape(oldCost),shape(oldList)
  subject,label,route = c,name,{}
  original.recalculateContinuousEffects(reference)
  expect(next(route)==nil,name..': reference entered a shortcut')
  candidate.recalculateContinuousEffects(g)
  expect(shape(g)==shape(reference) and _JSON.stringify(g)==_JSON.stringify(reference),
    name..': optimized and reference states differ')
  expect(route[1]==expected[1] and route[2]==expected[2],
    name..': unexpected guard decisions '..tostring(route[1])..' / '..tostring(route[2]))
  expect(c.colorReq~=oldCost and c.colorReq~=c.baseColorReq and shape(c.colorReq)==shape(c.baseColorReq),
    name..': missing fresh shallow copy of base cost')
  expect(c.influencingEffects~=oldList and getmetatable(c.influencingEffects)==arrayTag,
    name..': effect list reused')
  expect(shape(oldCost)==costContents and shape(oldList)==listContents,name..': retained object mutated')
  if verify then verify(c,g) end
  counts.total = counts.total + 1
  if route[1] then counts.fastReset = counts.fastReset+1 end
  if route[2] then counts.skipDescription = counts.skipDescription+1 end
end
local function test(name,expected,setup,verify,zone,location)
  local g,c = fixture(zone,location)
  if setup then setup(c,g) end
  exercise(name,g,c,expected,verify)
end
local function set(key,value) return function(c) put(c,key,value) end end
local function drop(key) return function(c) removeKey(c,key) end end
local function field(key,value) return function(c) assert(get(c,key)==value,key) end end
local function labels(n) return function(c) assert(#c.influencingEffects==n,label..': expected '..n..' labels, got '..#c.influencingEffects) end end

for _,v in ipairs({
  {'deck','DECK'},{'hand','HAND'},{'grave','GRAVE'},{'exile','EXILE'},
  {'unitZone','UNIT'},{'itemZone','ITEM'},{'erosionFront','EROSION_FRONT'},
  {'erosionBack','EROSION_BACK'},{'playZone','PLAY'}
}) do
  test('ordinary '..v[1],shortcuts,nil,labels(0),v[1],v[2])
end
test('null data',shortcuts,set('data',NULL),labels(0))
test('own undefined data',shortcuts,set('data',nil),function(c) assert(owns(c,'data')) end)
test('empty data',shortcuts,set('data',object()),labels(0))
test('empty data with deleted key',shortcuts,function(c)
  put(c,'data',object('freezeUntilTurn',5)); removeKey(c.data,'freezeUntilTurn')
end,labels(0))
test('empty array is not an ordinary data object',bothFallback,set('data',array()),labels(0))
test('own undefined in data',bothFallback,set('data',object('freezeUntilTurn',nil)),
  function(c) assert(owns(c.data,'freezeUntilTurn') and not get(c.data,'freezeUntilTurn')) end)
test('fresh equal containers',shortcuts,function(c)
  put(c,'colorReq',c.baseColorReq)
  put(c,'influencingEffects',array())
end,function(c)
  assert(owns(c.colorReq,'RED') and get(c.colorReq,'RED')==nil)
  put(c.colorReq,'BLUE',4); assert(c.baseColorReq.BLUE==1)
end)

for _,key in ipairs({'baseColorReq','colorReq','influencingEffects',
    'canActivateEffect','isImmuneToUnitEffects','power','damage','isrush','godMark'}) do
  test('missing '..key,resetFallback,drop(key),labels(0))
end
for _,key in ipairs({'basePower','baseDamage','baseIsrush','baseGodMark','baseCanAttack',
    'baseAcValue','baseShenyi','baseHeroic','baseAnnihilation','effects'}) do
  test('no base '..key,shortcuts,drop(key),labels(0))
end
for _,key in ipairs({'battleForbiddenByEffect','cannotBeAttackTargetByEffect',
    'cannotBeEffectTargetByEffect','battleImmuneByEffect','__lockPowerToBaseSourceName'}) do
  test('delete own undefined '..key,resetFallback,set(key,nil),
    function(c) assert(not owns(c,key),key) end)
end
test('undefined cost and effects still enumerable',shortcuts,function(c)
  put(c,'colorReq',nil); put(c,'influencingEffects',nil)
end,labels(0))
test('missing cost and base',resetFallback,function(c)
  removeKey(c,'baseColorReq');removeKey(c,'colorReq')
end,function(c) assert(#_Object.keys(c.colorReq)==0) end)
test('null activation differs from undefined',resetFallback,set('baseCanActivateEffect',NULL),
  field('canActivateEffect',NULL))
test('null immunity defaults false',shortcuts,set('baseIsImmuneToUnitEffects',NULL),
  field('isImmuneToUnitEffects',false))
-- Missing target and missing card ID compare equal in the reference guard.
test('missing gamecardId',resetFallback,drop('gamecardId'),labels(1))
test('power conversion',resetFallback,set('basePower','4'),field('power','40'))
test('false temporary activation',resetFallback,set('temporaryCanActivateEffect',false),
  field('canActivateEffect',false))
test('temporary immunity',resetFallback,set('temporaryImmuneToUnitEffects',true),
  field('isImmuneToUnitEffects',true))
test('false immunity overrides base',resetFallback,function(c)
  put(c,'baseIsImmuneToUnitEffects',true);put(c,'temporaryImmuneToUnitEffects',false)
end,field('isImmuneToUnitEffects',false))
test('own undefined temporary activation',shortcuts,set('temporaryCanActivateEffect',nil),
  field('canActivateEffect',true))
test('positive temporary power',resetFallback,set('temporaryPowerBuff',500),
  field('power',2500),'unitZone','UNIT')
test('negative temporary power',resetFallback,set('temporaryPowerBuff',-300),field('power',1700))
test('temporary damage',resetFallback,set('temporaryDamageBuff',2),field('damage',3))
test('individual power labels',resetFallback,function(c)
  put(c,'temporaryBuffDetails',object('power',array(
    object('sourceCardName','a','value',100),object('sourceCardName','b','value',200))))
  put(c,'temporaryPowerBuff',300)
end,function(c) assert(c.power==2300 and #c.influencingEffects==2) end)
for _,v in ipairs({{'temporaryRush','isrush'},{'temporaryHeroic','isHeroic'},
    {'temporaryAnnihilation','isAnnihilation'},{'temporaryCanAttackAny','temporaryCanAttackAny'}}) do
  test(v[1],resetFallback,set(v[1],true),function(c)
    assert(c[v[2]] and #c.influencingEffects==1)
  end)
end
for _,v in ipairs({{'isrush',true,false},{'isHeroic',true,false},{'isAnnihilation',true,false},
    {'isShenyi',true,false},{'godMark',true,false},{'acValue',9,2},{'canAttack',false,true},
    {'canActivateEffect',false,true},{'isImmuneToUnitEffects',true,false}}) do
  test('restore '..v[1],resetFallback,set(v[1],v[2]),field(v[1],v[3]))
end
test('target marker',resetFallback,set('declaredTargetMarkers',
  array(object('sourceCardName','effect','linkNumber',2))),labels(1))
test('protection',resetFallback,set('nextEffectProtection',true),labels(1),'unitZone','UNIT')
test('exhausted item',resetFallback,set('isExhausted',true),labels(1),'itemZone','ITEM')
test('exhausted unit',shortcuts,set('isExhausted',true),labels(0),'unitZone','UNIT')
test('granted equipment ability',resetFallback,set('effects',
  array(object('id','keep'),object('id','remove','grantedByEquipSourceId','source'))),
  function(c) assert(#c.effects==1 and c.effects[1].id=='keep') end)
test('unrelated effect',shortcuts,set('effects',array(object('id','keep'))),
  function(c) assert(#c.effects==1) end)
test('forced guard gets exactly one label',resetFallback,function(c,g)
  put(g,'battleState',object('forcedGuardTargetId',c.gamecardId))
end,labels(1),'unitZone','UNIT')
test('unrelated guard',shortcuts,function(c,g)
  put(g,'battleState',object('forcedGuardTargetId','other'))
end,labels(0),'unitZone','UNIT')
-- A present undefined flag, zero bonus or empty marker list is normal after
-- a cleanup pass. In contrast a present false activation override is active.
test('undefined temporary immunity',shortcuts,set('temporaryImmuneToUnitEffects',nil),
  field('isImmuneToUnitEffects',false))
test('empty markers',shortcuts,set('declaredTargetMarkers',array()),labels(0))
test('undefined markers',shortcuts,set('declaredTargetMarkers',nil),labels(0))
test('empty bonus details',shortcuts,set('temporaryBuffDetails',object()),labels(0))
test('only damage details',shortcuts,set('temporaryBuffDetails',object('damage',array())),labels(0))
test('own power detail even if undefined',resetFallback,set('temporaryBuffDetails',object('power',nil)),labels(0))
test('empty power detail list',resetFallback,set('temporaryBuffDetails',object('power',array())),labels(0))
test('zero temporary power',shortcuts,set('temporaryPowerBuff',0),field('power',2000))
test('zero temporary damage',shortcuts,set('temporaryDamageBuff',0),field('damage',1))
test('null temporary power',shortcuts,set('temporaryPowerBuff',NULL),field('power',2000))
test('all ordinary cleanup fields together',shortcuts,function(c)
  put(c,'temporaryCanActivateEffect',nil)
  put(c,'temporaryImmuneToUnitEffects',nil)
  put(c,'temporaryPowerBuff',0)
  put(c,'temporaryDamageBuff',0)
  put(c,'declaredTargetMarkers',array())
  put(c,'temporaryBuffDetails',object())
  put(c,'data',object('lastMovedFromZone','HAND','lastMovedToZone','UNIT'))
end,function(c)
  assert(owns(c,'temporaryCanActivateEffect') and owns(c,'temporaryImmuneToUnitEffects'))
  assert(c.canActivateEffect and not c.isImmuneToUnitEffects and #c.influencingEffects==0)
end,'unitZone','UNIT')

test('from only',shortcuts,set('data',object('lastMovedFromZone','DECK')),labels(0))
test('to only',shortcuts,set('data',object('lastMovedToZone','HAND')),labels(0))
test('reverse provenance',shortcuts,set('data',object('lastMovedToZone','DECK','lastMovedFromZone',nil)),
  function(c) assert(owns(c.data,'lastMovedFromZone') and c.data.lastMovedToZone=='DECK') end)
test('third data field requires fallback',bothFallback,set('data',
  object('lastMovedFromZone','HAND','lastMovedToZone','UNIT','permanentEffectSilenced',true)),labels(1))
test('provenance plus silence',bothFallback,set('data',
  object('lastMovedFromZone','HAND','fullEffectSilencedTurn',5)),labels(1))
test('silence in different zone',bothFallback,set('data',
  object('fullEffectSilencedTurn',5,'fullEffectSilencedZones',array('HAND'))),labels(0))
test('silence in current zone',bothFallback,set('data',
  object('fullEffectSilencedTurn',5,'fullEffectSilencedZones',array('DECK'))),labels(1))
test('unknown provenance-like key',bothFallback,set('data',object('lastMovedToZoneX',nil)),labels(0))
test('cleared keys enable later skip',resetFallback,set('data',
  object('accessTapValue',2,'cannotAllianceByEffect',false,'lastMovedToZone','DECK')),
  function(c) assert(#_Object.keys(c.data)==1 and c.data.lastMovedToZone=='DECK') end)
test('strip linked defense flags',resetFallback,set('data',object('cannotDefendTurn',5,
  'cannotDefendSourceName','example','cannotDefendContinuousSourceCardId','source')),
  function(c) assert(#_Object.keys(c.data)==0) end)
test('temporary immunity expires',bothFallback,set('data',object('clearMirrorActiveTurn',5)),
  function(c) assert(c.data.unaffectedByOtherCardEffects and #c.influencingEffects==1) end)
test('temporary shenyi',bothFallback,set('data',object('tempShenyiUntilTurn',5)),
  function(c) assert(c.isShenyi and #c.influencingEffects==1) end)
test('forced attack',bothFallback,set('data',object('forcedAttackTurn',5)),labels(1))
test('activation blocked',bothFallback,set('data',object('cannotActivateUntilTurn',5)),
  function(c) assert(not c.canActivateEffect and #c.influencingEffects==1) end)
test('conditional attack targets',bothFallback,set('data',
  object('canAttackReadyUntilTurn',6,'canAttackExhaustedUntilTurn',5)),
  function(c) assert(c.data.canAttackReady and c.data.canAttackExhausted and #c.influencingEffects==2) end)
test('stale attack permissions removed',resetFallback,set('data',
  object('canAttackAnyUnit',true,'canAttackAnyUnitUntilTurn',4,'canAttackAnyUnitSourceName','source')),
  function(c) assert(#_Object.keys(c.data)==0 and #c.influencingEffects==0) end)
test('freeze and source',bothFallback,set('data',object('freezeUntilTurn',5,'freezeSourceName','ice')),
  function(c)
    assert(not c.canActivateEffect and c.data.indestructibleByEffect)
    assert(c.influencingEffects[1].sourceCardName=='ice')
  end,'unitZone','UNIT')
test('non-number turn',bothFallback,function(c,g) put(g,'turnCount','5') end,labels(0))

-- Reuse one live card across recalculations. Neither a positive nor a negative
-- fast-path decision may be cached after an effect starts, ends or expires.
do
  local g,c = fixture('unitZone','UNIT')
  exercise('clean before buff',g,c,shortcuts,labels(0))
  put(c,'temporaryPowerBuff',1000)
  put(c,'temporaryImmuneToUnitEffects',true)
  put(c,'temporaryCanActivateEffect',false)
  exercise('buff starts',g,c,resetFallback,function(card)
    assert(card.power==3000 and card.isImmuneToUnitEffects and not card.canActivateEffect)
  end)
  put(c,'temporaryPowerBuff',0)
  put(c,'temporaryImmuneToUnitEffects',nil)
  put(c,'temporaryCanActivateEffect',nil)
  exercise('buff removed but current stats still differ',g,c,resetFallback,function(card)
    assert(card.power==2000 and not card.isImmuneToUnitEffects and card.canActivateEffect)
  end)
  exercise('base stats restored',g,c,shortcuts,labels(0))
  put(c,'data',object('lastMovedFromZone','HAND','lastMovedToZone','UNIT'))
  exercise('zone provenance only',g,c,shortcuts,labels(0))
  put(c.data,'freezeUntilTurn',5)
  exercise('freeze active',g,c,bothFallback,field('canActivateEffect',false))
  put(g,'turnCount',6)
  exercise('freeze expired',g,c,bothFallback,function(card)
    assert(card.canActivateEffect and not owns(card.data,'indestructibleByEffect'))
    assert(#card.influencingEffects==0)
  end)
  removeKey(c.data,'freezeUntilTurn')
  exercise('provenance remains',g,c,shortcuts,labels(0))
end

-- Check malformed inputs directly. Do not force the generic callback to
-- process invalid records it was never intended to accept.
local guardCases=0
local function refused(card,game)
  assert(not empty(card,game) and not reset(card,game))
  guardCases=guardCases+1
end
do
  local g,c = fixture()
  refused(nil,g); refused(NULL,g); refused({},g); refused(array(),g)
  refused(c,nil); refused(c,{}); refused(c,object('turnCount',NULL))
  refused(c,object('turnCount',nil)); refused(c,object())
end
assert(counts.fastReset>0 and counts.fastReset<counts.total)
assert(counts.skipDescription>counts.fastReset and counts.skipDescription<counts.total)
print(string.format('PASS %d reference comparisons; reset fast/fallback %d/%d; description skipped/fallback %d/%d; %d malformed guards',
  counts.total, counts.fastReset, counts.total-counts.fastReset,
  counts.skipDescription, counts.total-counts.skipDescription, guardCases))
