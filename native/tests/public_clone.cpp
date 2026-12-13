extern "C" {
#include <lua.h>
#include <lauxlib.h>
#include <lualib.h>
}
#include <cstdio>

namespace {
// Same hook contract as a session. Tiny allowances below force failures
// *inside* the C traversal without counting Lua test setup instructions.
int allowance=20000;
void tick(lua_State* L,lua_Debug*) {
    if(--allowance<=0) luaL_error(L,"card instruction limit reached");
}
#include "../full/public_clone.inc"

int prepare(lua_State* L) {
    const luaL_Reg libs[]={{"_G",luaopen_base},{"string",luaopen_string},
        {"table",luaopen_table},{"math",luaopen_math},{"utf8",luaopen_utf8}};
    for(const auto& lib:libs) {
        luaL_requiref(L,lib.name,lib.func,1);
        lua_pop(L,1);
    }
    const char* path=luaL_checkstring(L,1);
    if(luaL_loadfilex(L,path,"t")!=LUA_OK) return lua_error(L);
    lua_call(L,0,0);
    lua_getglobal(L,"_globalThis");
    lua_getfield(L,-1,"__clone");
    lua_setglobal(L,"original");
    lua_pop(L,1);
    bind_public_clone(L);
    if(lua_gettop(L)!=1) return luaL_error(L,"clone binding changed the stack");
    return 0;
}

constexpr char checks[]=R"LUA(
local clone=_globalThis.__clone
assert(clone~=original)
local undef=object('field',nil).field
local order=next(object())
local arrayValue=array(1,nil,false,NULL,'tail')
arrayValue.mode='extra'
local card=object('name','c','values',arrayValue,'undef',nil,'cost',3,'x',NULL)
local graph=object('one',card,'two',card,'arr',arrayValue,'pending',nil,'null',NULL)
put(graph,'self',graph)
put(card,'root',graph)
local specialKey={}
arrayValue[specialKey]=graph
local callback=function() return 3 end
put(graph,'callback',callback)

local function verify(g)
  assert(g~=graph and g.self==g and getmetatable(g)==getmetatable(graph))
  assert(g.one==g.two and g.one~=card and g.one.root==g)
  assert(g.one.values==g.arr and arrayValue~=g.arr and g.arr.mode=='extra')
  assert(g.arr[specialKey]==g and g.arr[2]==undef and g.arr[3]==false and g.arr[4]==NULL)
  assert(getmetatable(g.arr)==getmetatable(arrayValue))
  assert(g[order]~=graph[order] and table.concat(g[order])==table.concat(graph[order]))
  assert(g.one[order]~=card[order] and table.concat(g.one[order])==table.concat(card[order]))
  assert(g.callback==callback and g.one.undef==undef and g.pending==undef and g.null==NULL)
  removeKey(g.one,'name')
  put(g.one,'attr',42)
  g.arr[1]=99
  assert(g.two.name==nil and card.name=='c' and card.attr==nil and g.two.attr==42)
  assert(table.concat(g.one[order])~=table.concat(card[order]))
  assert(g.two.values[1]==99 and arrayValue[1]==1)
end
verify(original(graph))
verify(clone(graph))
for _,x in ipairs({true,false,NULL,undef,-1,'t',callback}) do assert(clone(x)==x) end
assert(clone(nil)==nil)
local sparse={ [0]=true, [1]=42, [2^32]=false, [-1]=34, foo=42 }
local copied=clone(sparse)
for k,v in pairs(sparse) do assert(copied[k]==v) end
local map,set,key=_Map(),_Set(),object('d',5)
get(map,'set')('foo',key)
get(set,'add')('bar')
local nested=clone(object('map',map,'set',set,'key',key))
assert(get(nested.map,'get')('foo')==nested.key and nested.key~=key and get(nested.set,'has')('bar'))

-- This depth must not consume a corresponding number of native frames.
local deep={}
local node=deep
for i=1,15000 do node.x={};node=node.x end
node.root=deep
local result=clone(deep)
node=result
for i=1,15000 do node=node.x end
assert(node.root==result and result~=deep)
local wide={}
for i=1,10000 do wide[i]=i end
function budget()
  local ok,err=pcall(clone,wide)
  assert(not ok and err:find('card instruction limit reached',1,true))
end
function again() verify(clone(graph)) end
)LUA";

bool run(lua_State* L,const char* runtime) {
    lua_pushcfunction(L,prepare);
    lua_pushstring(L,runtime);
    if(lua_pcall(L,1,0,0)!=LUA_OK) return false;
    if(luaL_loadbufferx(L,checks,sizeof(checks)-1,"@clone_checks","t")!=LUA_OK ||
       lua_pcall(L,0,0,0)!=LUA_OK) return false;
    for(int i=1;i<=4;++i) {
        allowance=i;
        lua_getglobal(L,"budget");
        if(lua_pcall(L,0,0,0)!=LUA_OK) return false;
        allowance=20000;
        lua_getglobal(L,"again");
        if(lua_pcall(L,0,0,0)!=LUA_OK) return false;
    }
    return true;
}
} // namespace

int main(int argc,char** argv) {
    if(argc!=2) return 2;
    lua_State* L=luaL_newstate();
    if(!L) return 1;
    const bool ok=run(L,argv[1]);
    if(ok) std::puts("PASS public clone identity, order, sentinels, aliases, cycles, depth and instruction budget");
    else std::fprintf(stderr,"%s\n",lua_tostring(L,-1) ? lua_tostring(L,-1) : "clone test failed");
    lua_close(L);
    return ok ? 0 : 1;
}
