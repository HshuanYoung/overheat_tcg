// Compile the game's rule dialect at build time. No JavaScript engine, Node,
// socket, filesystem or wall-clock dependency is linked into the client.
import ts from 'typescript';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = resolve(process.argv[2] ?? 'build/full');
mkdirSync(out, {recursive:true});
const read = file => readFileSync(join(root,file),'utf8').replace(/\r\n/g,'\n');
const quote = value => JSON.stringify(value).replace(/\\u([a-f0-9]{4})/gi,'\\u{$1}');
const K = ts.SyntaxKind;
const list = (xs, f) => xs.map(f).join(',');
const name = n => '_' + n.text.replaceAll('$','_dollar_');
const ref = m => 'Modules[' + quote(m) + ']';
const nil = 'nil';
const lazy = e => 'function() return ' + e + ' end';
const bin = { '===':'==','!==':'~=', '==':'==', '!=':'~=', '*':'*','-':'-', '/':'/', '%':'%', '**':'^' };
const cmp = {'<':'lt','>':'gt','<=':'le','>=':'ge'};
const short = {'||':'either','&&':'both','??':'coalesce'};
const classes = ['EventEngine','AtomicEffectExecutor'];
const services = ['GameService','ServerGameService'];
const rel = (f,s) => posix.normalize(posix.join(dirname(f).replaceAll('\\','/'),s)).replace(/\.ts$/,'');
const skipImports = ['../socket','clsx','tailwind-merge'];
const modules = new Map();
const printedNames = new Set();
const cards = readdirSync(join(root,'src/scripts')).filter(s=>/^\d{9}\.ts$/.test(s)).sort();
if (cards.length!==644) throw Error('Reconcile the card inventory before publishing a new rule pack');
const server = 'server/ServerGameService';
const library = 'server/card_loader';

// Only the local game path is linked. The distribution has no cheat-draw,
// privileged bot, browser transport, live timers, or player account code.
function select(n,file) {
  if(file==='src/lib/utils' && ['cn','getCardImageUrl'].includes(n.name?.text)) return false;
  if(file===server && ts.isExpressionStatement(n) && n.getText().startsWith('AtomicEffectExecutor.setDrawCardSelector')) return false;
  return true;
}

function compile(file) {
  if(modules.has(file) || file===library) return;
  modules.set(file,'');
  const source = read(file+'.ts');
  const js = ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext,removeComments:true
  },fileName:file+'.ts'}).outputText;
  const tree = ts.createSourceFile(file,js,ts.ScriptTarget.ESNext,true);
  if (/^src\/scripts\/\d+$/.test(file)) {
    function collectNames(n) {
      if(ts.isPropertyAssignment(n) && n.name.text==='fullName' && ts.isStringLiteral(n.initializer))
        printedNames.add(n.initializer.text);
      ts.forEachChild(n,collectNames);
    }
    collectNames(tree);
  }
  const imports = new Map(), exports = new Map(), declared = new Set();
  let uid=0, currentClass, breakTarget, continueTarget, inTry=false;
  const temp = ()=>'t'+(++uid);
  const fail = n => {throw Error(file+': '+K[n.kind]+' '+n.getText().slice(0,160))};
  const key = n=>ts.isComputedPropertyName(n)? exp(n.expression) : quote(n.text);
  const getKey = n=> ts.isElementAccessExpression(n)?exp(n.argumentExpression):key(n.name);
  const property = (o,k)=>'get('+o+','+k+')';
  const decl = (n, v, top=false) => {
    if(ts.isIdentifier(n)) {
      if(top) declared.add(name(n));
      return (top?'':'local ')+name(n)+'='+v+'\n';
    }
    const t=temp();
    let result='local '+t+'='+v+'\n';
    for(const [i,p] of n.elements.entries()) {
      if(ts.isOmittedExpression(p)) continue;
      if(p.dotDotDotToken) fail(p);
      let a = property(t,ts.isArrayBindingPattern(n)?i:key(p.propertyName||p.name));
      if(p.initializer) a='fallback('+a+','+lazy(exp(p.initializer))+')';
      result+=decl(p.name,a,top);
    }
    return result;
  };
  function assign(n,rhs,op='=') {
    if(ts.isParenthesizedExpression(n)) return assign(n.expression,rhs,op);
    if(ts.isArrayLiteralExpression(n)) {
      const t=temp();
      return 'do local '+t+'='+rhs+'\n'+n.elements.map((e,i)=>ts.isOmittedExpression(e)?'':assign(e,property(t,i))).join('')+'end\n';
    }
    if(op!=='=') rhs=operation(exp(n),op.slice(0,-1),rhs);
    if(ts.isIdentifier(n)) return name(n)+'='+rhs+'\n';
    if(ts.isPropertyAccessExpression(n)||ts.isElementAccessExpression(n))
      return 'put('+exp(n.expression)+','+getKey(n)+','+rhs+')\n';
    fail(n);
  }
  function fn(n) {
    const params=[], init=[];
    for(const p of n.parameters) {
      if(p.dotDotDotToken) {params.push('...');init.push(decl(p.name,'array(...)'));continue;}
      const t=ts.isIdentifier(p.name)?name(p.name):temp();
      params.push(t);
      if(p.initializer) init.push('if '+t+'==nil then '+t+'='+exp(p.initializer)+' end\n');
      if(!ts.isIdentifier(p.name)) init.push(decl(p.name,t));
    }
    const old = [breakTarget,continueTarget,inTry];
    [breakTarget,continueTarget,inTry]=[null,null,false];
    const body=ts.isBlock(n.body)?statements(n.body.statements):'return ('+exp(n.body)+')';
    [breakTarget,continueTarget,inTry]=old;
    return 'function('+params.join(',')+')\n'+init.join('')+body+'\nend';
  }
  function operation(a,op,b) {
    if(bin[op]) return '('+a+' '+bin[op]+' '+b+')';
    if(cmp[op]) return cmp[op]+'('+a+','+b+')';
    if(short[op]) return short[op]+'('+a+','+lazy(b)+')';
    if(op==='+') return 'plus('+a+','+b+')';
    if(op==='in') return 'owns('+b+','+a+')';
    if(op==='instanceof') return 'instanceof('+a+','+b+')';
    if(['&','|','^','>>>','>>','<<'].includes(op)) return 'bitop('+a+','+quote(op)+','+b+')';
    throw Error(file+': unsupported operator '+op);
  }
  function exp(n) {
    if(!n) return nil;
    if(ts.isIdentifier(n)) {
      if(n.text==='undefined') return nil;
      return imports.get(n.text)??name(n);
    }
    if(ts.isStringLiteralLike(n)) return quote(n.text);
    if(ts.isNumericLiteral(n)) return n.text;
    if(ts.isParenthesizedExpression(n)||ts.isAwaitExpression(n)) return exp(n.expression);
    if(ts.isObjectLiteralExpression(n)) {
      let fields=n.properties;
      if(file===server && fields.some(f=>f.name?.text==='botMove')) {
        const begin=fields.findIndex(f=>f.name?.text==='getBotDifficulty');
        const end=fields.findIndex(f=>f.name?.text==='assignGameCardIds');
        if(begin<0||end<=begin) fail(n);
        fields=fields.filter((f,i)=>(i<begin||i>=end||['getStoryPlayEffect','getEffectTargetCount'].includes(f.name.text))
          && !['prepareHardAiOpeningHand','createPracticeGameState','recoverBotPendingQueryFailure'].includes(f.name.text));
      }
      if(fields.length>80) return '(function() local o=object()\n'+fields.map(p=>
        'put(o,'+key(p.name)+','+(ts.isMethodDeclaration(p)?fn(p):exp(p.initializer))+')\n').join('')+'return o end)()';
      return 'object('+list(fields,p=>{
        if(ts.isSpreadAssignment(p)) return 'SPREAD,'+exp(p.expression);
        return key(p.name)+','+(ts.isShorthandPropertyAssignment(p)?exp(p.name):ts.isMethodDeclaration(p)?fn(p):exp(p.initializer));
      })+')';
    }
    if(ts.isArrayLiteralExpression(n)) return 'array('+list(n.elements,exp)+')';
    if(ts.isSpreadElement(n)) return 'spread('+exp(n.expression)+')';
    if(ts.isArrowFunction(n)||ts.isFunctionExpression(n)) return fn(n);
    if(ts.isPropertyAccessExpression(n)||ts.isElementAccessExpression(n)) {
      const obj=exp(n.expression), k=getKey(n);
      return ts.isOptionalChain(n)?'maybe('+obj+','+lazy(k)+')':property(obj,k);
    }
    if(ts.isCallExpression(n)||ts.isNewExpression(n)) {
      if(ts.isNewExpression(n)&&n.expression.text==='Promise') {
        // No other async continuation may be discarded. The native host has
        // its own instruction budget and shows animations after resolution.
        if(file!==server || !n.getText().includes('setTimeout(')) fail(n);
        return nil;
      }
      const target=exp(n.expression), args=n.arguments||[], a=list(args,exp);
      const call=args.some(ts.isSpreadElement)?'invoke('+target+',array('+a+'))':'('+target+')('+a+')';
      if(ts.isOptionalChain(n)) return 'optcall('+target+',function(f) return f('+a+') end)';
      return '('+call+')'; // collapse Lua varargs including void returns
    }
    if(ts.isBinaryExpression(n)) {
      const op=ts.tokenToString(n.operatorToken.kind);
      if(n.operatorToken.kind>=K.FirstAssignment && n.operatorToken.kind<=K.LastAssignment)
        return '(function() '+assign(n.left,exp(n.right),op)+' return '+exp(n.left)+' end)()';
      return operation(exp(n.left),op,exp(n.right));
    }
    if(ts.isPrefixUnaryExpression(n)||ts.isPostfixUnaryExpression(n)) {
      const a=exp(n.operand);
      if(n.operator===K.ExclamationToken) return '(not truth('+a+'))';
      if(n.operator===K.MinusToken) return '(-'+a+')';
      if(n.operator===K.PlusToken) return '_Number('+a+')';
      if([K.PlusPlusToken,K.MinusMinusToken].includes(n.operator))
        return '(function() local old='+a+'; '+assign(n.operand,'1',n.operator===K.PlusPlusToken?'+=':'-=')+'return '+(ts.isPostfixUnaryExpression(n)?'old':a)+' end)()';
      fail(n);
    }
    if(ts.isTemplateExpression(n))return '('+quote(n.head.text)+n.templateSpans.map(x=>'..str('+exp(x.expression)+')..'+quote(x.literal.text)).join('')+')';
    if(ts.isConditionalExpression(n)) return 'choose('+exp(n.condition)+','+lazy(exp(n.whenTrue))+','+lazy(exp(n.whenFalse))+')';
    if(ts.isTypeOfExpression(n)) return 'typeof('+exp(n.expression)+')';
    if(ts.isDeleteExpression(n)) return 'removeKey('+exp(n.expression.expression)+','+getKey(n.expression)+')';
    if(n.kind===K.ThisKeyword) return currentClass??fail(n);
    if(n.kind===K.RegularExpressionLiteral) return 'pattern('+quote(n.text)+')';
    if(n.kind===K.TrueKeyword) return 'true';
    if(n.kind===K.FalseKeyword) return 'false';
    if(n.kind===K.NullKeyword) return 'NULL';
    if(n.kind===K.OmittedExpression) return nil;
    fail(n);
  }
  function loop(n) {
    const old=[breakTarget,continueTarget];
    breakTarget=temp(); continueTarget=temp();
    let init='',step='',head='',tail='end';
    if(ts.isForOfStatement(n)) {
      const t=temp();
      head='for _, '+t+' in iterate('+exp(n.expression)+') do\n'+decl(n.initializer.declarations[0].name,t);
    } else if(ts.isDoStatement(n)) {
      head='repeat\n'; tail='until not truth('+exp(n.expression)+')';
    } else {
      if(n.initializer) init=stmt(n.initializer);
      if(n.incrementor) step='discard('+exp(n.incrementor)+')\n';
      head='while truth('+exp(n.condition??n.expression)+') do\n';
    }
    const code='do\n'+init+head+'do\n'+stmt(n.statement)+'end\n::'+continueTarget+'::\n'+step+tail+'\n::'+breakTarget+'::\nend\n';
    [breakTarget,continueTarget]=old;
    return code;
  }
  function attempt(n) {
    const outer=inTry;
    inTry=true;
    let code='do local ok,value,returned=pcall(function()\n'+stmt(n.tryBlock)+'end)\n';
    if(n.catchClause) {
      const v=n.catchClause.variableDeclaration;
      code+='if not ok then ok,value,returned=pcall(function()\n'+(v?decl(v.name,'caught(value)'):'')+stmt(n.catchClause.block)+'end) end\n';
    }
    inTry=outer;
    if(n.finallyBlock) code+=stmt(n.finallyBlock);
    return code+'if not ok then error(value,0) end\nif returned then return value'+(outer?',true':'')+' end end\n';
  }
  function stmt(n,top=false) {
    if(!select(n,file)) return '';
    if(ts.isImportDeclaration(n)||ts.isEmptyStatement(n)) return '';
    if(ts.isExportAssignment(n)) return 'exports.default='+exp(n.expression)+'\n';
    if(ts.isExportDeclaration(n)){
      if(!n.moduleSpecifier) for(const p of n.exportClause.elements) exports.set(p.name.text,exp(p.propertyName||p.name));
      return '';
    }
    const exported=n.modifiers?.some(m=>m.kind===K.ExportKeyword);
    if(exported&&n.name) exports.set(n.name.text,name(n.name));
    if(ts.isVariableStatement(n)||ts.isVariableDeclarationList(n)) return (n.declarationList??n).declarations.map(d=>{
      if(exported) exports.set(d.name.text,name(d.name));
      if(services.includes(d.name.text))currentClass=name(d.name);
      return decl(d.name,exp(d.initializer),top);
    }).join('');
    if(ts.isClassDeclaration(n)) {
      if(!classes.includes(n.name.text)) fail(n);
      currentClass=name(n.name);
      return decl(n.name,'object()',top)+n.members.map(m=>'put('+currentClass+','+key(m.name)+','+(ts.isMethodDeclaration(m)?fn(m):exp(m.initializer))+')\n').join('');
    }
    if(ts.isFunctionDeclaration(n)) return decl(n.name,fn(n),top);
    if(ts.isBlock(n)) return 'do\n'+statements(n.statements)+'end\n';
    if(ts.isIfStatement(n)) return 'if truth('+exp(n.expression)+') then\n'+stmt(n.thenStatement)+(n.elseStatement?'else\n'+stmt(n.elseStatement):'')+'end\n';
    if(ts.isReturnStatement(n))return 'do return '+exp(n.expression)+(inTry?',true':'')+' end\n';
    if(ts.isThrowStatement(n))return 'error('+exp(n.expression)+',0)\n';
    if(ts.isTryStatement(n))return attempt(n);
    if(ts.isExpressionStatement(n)) {
      const x=n.expression;
      if(ts.isBinaryExpression(x)&&x.operatorToken.kind>=K.FirstAssignment&&x.operatorToken.kind<=K.LastAssignment)
        return assign(x.left,exp(x.right),ts.tokenToString(x.operatorToken.kind));
      return 'discard('+exp(x)+')\n';
    }
    if(ts.isSwitchStatement(n)){
      const old=breakTarget; breakTarget=temp();
      const v=temp(), clauses=n.caseBlock.clauses, labels=clauses.map(()=>temp()), fallback=clauses.findIndex(ts.isDefaultClause);
      const body='do local '+v+'='+exp(n.expression)+'\n'+clauses.map((c,i)=>c.expression?'if '+v+'=='+exp(c.expression)+' then goto '+labels[i]+' end\n':'').join('')+
        'goto '+(labels[fallback]??breakTarget)+'\n'+clauses.map((c,i)=>'::'+labels[i]+':: do\n'+statements(c.statements)+'end\n').join('')+'::'+breakTarget+':: end\n';
      breakTarget=old;
      return body;
    }
    if(ts.isIterationStatement(n,false))return loop(n);
    if(ts.isBreakStatement(n))return 'goto '+(breakTarget??fail(n))+'\n';
    if(ts.isContinueStatement(n))return 'goto '+(continueTarget??fail(n))+'\n';
    fail(n);
  }
  function statements(stmts,top=false) {
    return [...stmts.filter(ts.isFunctionDeclaration),...stmts.filter(n=>!ts.isFunctionDeclaration(n))].map(s=>stmt(s,top)).join('');
  }
  for(const s of tree.statements) if(ts.isImportDeclaration(s)) {
    const source=s.moduleSpecifier.text;
    if(skipImports.includes(source)||source.startsWith('./ai/'))continue;
    if(!source.startsWith('.'))fail(s);
    const dep=rel(file,source);
    compile(dep);
    for(const item of s.importClause.namedBindings.elements)
      imports.set(item.name.text,ref(dep)+'['+quote((item.propertyName??item.name).text)+']');
  }
  const body=statements(tree.statements,true);
  const prelude='local exports='+ref(file)+'\n'+(declared.size?'local '+[...declared].join(',')+'\n':'');
  const end=[...exports].map(([key,v])=>'exports['+quote(key)+']='+v+'\n').join('');
  modules.delete(file);
  modules.set(file, prelude+body+end);
}

compile(server);
for(const f of cards) compile('src/scripts/'+f.slice(0,-3));
for(const entry of ['driver','probe']) compile('native/full/'+entry);
// Lists of names offered for declarations use Chinese collation. Bake the
// ranks into the pack so the two platforms do not need separate ICU builds.
const ranks=[...printedNames].sort(new Intl.Collator('zh-CN').compare)
  .map((s,i)=>'NameRank['+quote(s)+']='+i).join('\n');
const init='NameRank={}\n'+ranks+'\n'+[...modules.keys()].map(k=>ref(k)+'={}').join('\n')+'\n';
const bind = cards.map(f=>'register('+ref('src/scripts/'+f.slice(0,-3))+')').join('\n')+'\n';
const luaSource = name => read('native/full/'+name+'.lua').trimEnd()+'\n\n';
const chunks = new Map([['runtime',luaSource('runtime')+'\n'+luaSource('json')],['modules',init],...modules,
  ['registry',bind],['dispatch',luaSource('dispatch')]]);

// The protocol identifies canonical rules, shared by the reference and
// optimized backends. Give the executable Lua its own reproducible digest.
// Pin both entire modules (including isFullEffectSilenced, object tags and
// closure bindings) so ANY change falls back until reviewed and re-tested.
const engine='src/services/EventEngine';
const fingerprint=key=>createHash('sha256').update(chunks.get(key)).digest('hex');
const specialized=new Map();
if(process.argv.includes('--reference')) {
  console.log('Continuous effects: reference backend');
} else if(fingerprint(engine)==='76d4b0212c034d7b1b20b90403acf381945152eedf5da22245b77e75057629e1' &&
          fingerprint('runtime')==='249e43c2a8ea233269a72a4f40c3b36f56a99d0d70eefd1c968949d387827748') {
  const reset='get(_allCards,"forEach"))(function(_card)\n';
  const describe='if truth(both(_card,function() return ((get(_EventEngine,"isFullEffectSilenced"))(_gameState,_card)) end)) then\n';
  const code=chunks.get(engine);
  if([reset,describe].some(anchor=>code.split(anchor).length!==2))
    throw Error('Missing or ambiguous continuous effect callback');
  specialized.set('runtime',chunks.get('runtime')+luaSource('continuous'));
  specialized.set(engine,code
    .replace(reset,reset+'if resetOrdinaryCard(_card,_gameState) then return end\n')
    .replace(describe,'if noContinuousData(_card,_gameState) then return end\n'+describe));
  console.log('Continuous effects: specialized backend');
} else {
  console.warn('Continuous effects changed, using reference backend');
}
// Each suffix shares its own chunk's lexical scope. Only public rooms
// compile them. Pin the JS value model and all view/numbering logic so
// changes take the generic route until reviewed against the tests.
const authority=new Map([['dispatch',luaSource('public_dispatch')]]);
if(!process.argv.includes('--reference') &&
   fingerprint('runtime')==='249e43c2a8ea233269a72a4f40c3b36f56a99d0d70eefd1c968949d387827748' &&
   fingerprint('native/full/driver')==='80d6118f3e1901a9112867675e0a6ef1a6dcd9139847e605a0685183f21343ca') {
  authority.set('runtime',luaSource('public_values'));
  authority.set('native/full/driver',luaSource('public_driver'));
}
const hash=createHash('sha256');
const emitted=createHash('sha256');
const serverEmitted=createHash('sha256');
let header='';
for(const [key,canonical] of chunks) {
  const code=specialized.get(key)??canonical;
  const extra=authority.get(key)??'';
  if((code+extra).includes(')LUA"'))throw Error('Invalid Lua delimiter in '+key);
  const testOnly=key.startsWith('native/full/probe');
  if(!testOnly) {
    hash.update(key+'\0'+canonical+'\0');
    emitted.update(key+'\0'+code+'\0');
    serverEmitted.update(key+'\0'+code+extra+'\0');
  }
  const path=join(out,key+'.lua');
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,code);
  if(testOnly)header+='#ifdef OVERHEAT_PROBE\n';
  header+='{ "@'+key+'.lua", R"LUA('+code+')LUA"';
  if(extra) header+='\n#ifdef OVERHEAT_SERVER_CACHE\nR"LUA('+extra+')LUA"\n#endif\n';
  header+=' },\n';
  if(testOnly)header+='#endif\n';
}
const digest=hash.digest('hex');
writeFileSync(join(out,'backend.sha256'),emitted.digest('hex')+'\n');
writeFileSync(join(out,'server_backend.sha256'),serverEmitted.digest('hex')+'\n');
writeFileSync(join(out,'pack_version.hpp'),'#pragma once\ninline constexpr char overheat_pack_version[] = "'+digest+'";\n');
writeFileSync(join(out,'pack.inc'),header+'{ "@version", "PACK_VERSION=\\"'+digest+'\\"" },\n');
console.log(cards.length+' cards / '+modules.size+' modules / '+digest);
