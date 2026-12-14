// node --import tsx script/test-status-native.mts <overheat_full.exe> [Godot fixture.json]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';
import { dispatch } from '../native/full/driver';
import { initServerCardLibrary } from '../server/card_loader';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { ClientBattle } from '../server/clientBattle';
import { getPlayerStatus } from '../src/lib/playerOngoingEffects';
import { createFixture } from './p0-battle-scenario.mts';

const [, , executable, dump] = process.argv;
assert(executable, 'Pass the native rules executable');
await initServerCardLibrary();
const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe','pipe','inherit'] });
const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
async function ask(request: unknown) {
  child.stdin.write(JSON.stringify(request) + '\n');
  const reply = await lines.next();
  assert.ok(!reply.done);
  const response = JSON.parse(reply.value);
  assert.ok(!response.luaError && !response.error, response.luaError || response.error);
  return response;
}
const card = (cardRef: string) => ({cardRef});
try {
  await ask({op:'start',seed:2,order:'first',auto:false});
  const { packVersion } = (await ask({op:'save'})).save;
  const accounts = [new ClientBattle(),new ClientBattle()];
  const views: any[] = [];
  for (const copies of [2, 1, 0]) {
    const setup = createFixture();
    const a = setup.players.player, b = setup.players.opponent;
    a.unitZone = [card('104020339'),null,card('104020310'),null,card('101130233'),copies === 2 ? card('104010308') : null];
    b.unitZone[2] = copies ? card('104010308') : null;
    for (const p of [a,b]) {
      p.erosionBack[0] = card('103000080');
      p.erosionBack[1] = card('103000081');
      p.erosionFront[0] = card('103000083');
      p.erosionFront[1] = card('103000137');
    }
    const game = createSandboxGameState({sandbox:setup,gameId:'status',playerUid:'A',opponentUid:'B',
      playerName:'我方',opponentName:'对手'});
    const req = {op:'resume',save:JSON.parse(JSON.stringify({packVersion,game,auto:false,rng:2,version:1,
      practice:'',ids:{},nextId:0,events:[],revision:1,payment:null,menu:'',attempts:{},turn:game.turnCount}))};
    const compiled = await ask(req);
    const js = await dispatch(req);
    const seats = game.playerIds.map(uid => getPlayerStatus(game,uid));
    assert.deepEqual(compiled.players.map((p:any)=>p.status), seats);
    assert.deepEqual(js.players.map((p:any)=>p.status), seats);
    for (const [i, uid] of game.playerIds.entries()) {
      const local = accounts[i].view(game,uid)!;
      assert.deepEqual(local.players[0].status,seats[i]);
      assert.deepEqual(local.players[1].status,seats[1-i]);
      const rules=seats[i].rules;
      assert.equal(rules.length, copies ? 1 : 0);
      if (copies) {
        assert.equal(rules[0].sources.length,copies);
        assert.equal(rules[0].sources.filter(s=>s.own).length, Number(i===1 || copies===2));
      }
      assert.doesNotMatch(JSON.stringify(seats[i]),/gamecardId|uniqueId|playerUid|sourceCardId/);
      if (i === 0) views.push(local);
    }
    assert.deepEqual(seats.map(s=>s.wealth),[3,0]);
    assert.deepEqual(seats[0].contributions.map(s=>s.value),[2,1]);
    console.log('PASS',copies,'sources, compiled rules / local JS / both online seats',seats[0].rules.length,'rule(s), wealth',seats[0].wealth);
  }
  if (dump) writeFileSync(dump,JSON.stringify(views));
} finally {
  child.stdin.end();
  child.kill();
}
