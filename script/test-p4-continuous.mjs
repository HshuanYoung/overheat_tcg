// node script/test-p4-continuous.mjs [--build build/p4-cloud] [--cc /path/to/cc]
// Requires the existing native Lua libraries and compiler. No CMake, network
// or release pack changes. All generated files stay under build/p4-continuous-test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const {values:args}=parseArgs({options:{build:{type:'string'},cc:{type:'string'}}});
const root=fileURLToPath(new URL('../',import.meta.url));
const build=resolve(args.build||join(root,'build/p4-cloud'));
const work=join(root,'build/p4-continuous-test');
const native=join(root,'native/full');
const text=file=>readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const run=(file,argv)=>execFileSync(file,argv,{cwd:root,stdio:'inherit',windowsHide:true,timeout:90000});
const cache=text(join(build,'CMakeCache.txt'));
const setting=key=>cache.match(new RegExp('^'+key+':[^=]*=(.*)$','m'))?.[1];
let cc=args.cc||setting('CMAKE_C_COMPILER')||'cc';
if(!args.cc && !isAbsolute(cc)) {
  const next=join(dirname(setting('CMAKE_C_COMPILER_AR')||''),cc);
  if(existsSync(next)) cc=next;
}
const includes=join(setting('FETCHCONTENT_SOURCE_DIR_OVERHEAT_LUA_SOURCE')||
  join(build,'_deps/overheat_lua_source-src'),'src');
const libraries=['full_libraries','lua_vm'].map(name=>join(build,'lua','liboverheat_'+name+'.a'));
for(const path of [join(includes,'lua.h'),...libraries]) {
  assert.ok(existsSync(path),'Build the native Lua libraries first: '+path);
}
mkdirSync(work,{recursive:true});
const reference=join(work,'reference'),candidate=join(work,'candidate');
for(const dir of [reference,candidate]){
  run(process.execPath,[join(native,'compile.mjs'),dir,...(dir===reference?['--reference']:[])]);
}
const protocol='a07abee66e4e8d290152127f248a8deeee287faf9e7a351a9157ee42d823f35e';
for(const dir of [reference,candidate]){
  assert.equal(text(join(dir,'pack_version.hpp')).match(/[a-f0-9]{64}/)?.[0],protocol,'0.4.2 protocol changed');
}
assert.equal(text(join(reference,'backend.sha256')).trim(),protocol,'reference backend not canonical');
const backend=text(join(candidate,'backend.sha256')).trim();
assert.match(backend,/^[a-f0-9]{64}$/);
assert.notEqual(backend,protocol,'specialization inactive');
console.log('Specialized backend:',backend);
const read=(dir,name)=>text(join(dir,name+'.lua'));
const engine='src/services/EventEngine';
const old=read(reference,engine),current=read(candidate,engine);
const guards=['resetOrdinaryCard','noContinuousData'].map(name=>'if '+name+'(_card,_gameState) then return end\n');
for(const guard of guards) assert.equal(current.split(guard).length,2,'expected one '+guard);
assert.ok(guards.reduce((code,guard)=>code.replace(guard,''),current)===old,
  'unexpected EventEngine change outside guarded callbacks');
assert.ok(read(candidate,'runtime')===read(reference,'runtime')+text(join(native,'continuous.lua')).trimEnd()+'\n\n',
  'unexpected runtime changes outside the specialization');

// Load trusted generated chunks using the same six libraries as FullSession.
// Lua code cannot load additional files or use the operating system.
const launcher=join(work,'runner.c');
writeFileSync(launcher,String.raw`#include <stdio.h>
#include <lauxlib.h>
#include <lualib.h>
int main(int argc, char **argv) {
    lua_State *L=luaL_newstate();
    if (!L) return 2;
    const luaL_Reg libs[]={{"_G",luaopen_base},{"math",luaopen_math},{"string",luaopen_string},
        {"table",luaopen_table},{"utf8",luaopen_utf8},{NULL,NULL}};
    for (const luaL_Reg *p=libs;p->name;p++) {
        luaL_requiref(L,p->name,p->func,1);
        lua_pop(L,1);
    }
    const char *blocked[]={"dofile","loadfile","load","collectgarbage",NULL};
    for (int i=0;blocked[i];i++) {lua_pushnil(L);lua_setglobal(L,blocked[i]);}
    for (int i=1;i<argc;i++) {
        if (luaL_loadfilex(L,argv[i],"t") || lua_pcall(L,0,0,0)) {
            fprintf(stderr,"%s\n",lua_tostring(L,-1));
            lua_close(L);
            return 1;
        }
    }
    lua_close(L);
    return 0;
}
`);
const bin=join(work,process.platform==='win32'?'runner.exe':'runner');
run(cc,['-std=c11','-I',includes,launcher,...libraries,'-lm','-o',bin]);
const pin=join(work,'pin.lua');
writeFileSync(pin,'referenceEngine=Modules["src/services/EventEngine"].EventEngine\n');
run(bin,[join(candidate,'runtime.lua'),join(candidate,'modules.lua'),join(candidate,'src/services/gameService.lua'),
  join(reference,engine+'.lua'),pin,join(candidate,engine+'.lua'),join(root,'script/test-p4-continuous.lua')]);
