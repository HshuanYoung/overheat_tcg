#include <overheat/packs.hpp>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>

using namespace overheat;
namespace {
void check(bool ok,const char* reason) {
    if(!ok) throw std::runtime_error(reason);
}
template<class F> void reject(F op) {
    try {op();} catch(const std::invalid_argument&) {return;}
    throw std::runtime_error("accepted an invalid module");
}
void edit(std::string& text,const std::string& from,const std::string& to) {
    const auto pos=text.find(from);
    check(pos!=std::string::npos,"missing test binding");
    text.replace(pos,from.size(),to);
}
UnitSources read_units(const char* path) {
    std::ifstream in(path,std::ios::binary);
    if(!in) throw std::runtime_error("unit file missing");
    const std::string data{std::istreambuf_iterator<char>(in),{}};
    reject([&]{UnitSources::decode(data.substr(0,data.size()-1));});
    reject([&]{UnitSources::decode(data+"x");});
    return UnitSources::decode(data);
}
void pause_cheer(Session& s) {
    // The opening hand includes id 9 (yellow supporter) and id 3 for its cost.
    s.start("offline-support",728);
    s.apply(1,{1001});
    s.apply(2,{});
    s.apply(3,{9});
    s.apply(4,{});
    const auto q=s.apply(5,{9});
    check(q.find("\"step\":\"effect\"")!=std::string::npos,"cheer prompt");
}
std::string confirm(Session& s,int expected) {
    const auto view=s.apply(6,{3});
    check(view.find("\"step\":\"main\"")!=std::string::npos,"discard failed");
    check(view.find("\"power\":"+std::to_string(expected)+",\"damage\":3")!=std::string::npos,"wrong power");
    return view;
}
void exercise(const UnitSources& base,const UnitSources& patch) {
    RulePacks registry;
    registry.stage_units("base",1,base);
    registry.activate("base");
    auto active=registry.create();
    pause_cheer(active);
    const auto checkpoint=active.save();
    auto unchanged=registry.create();
    unchanged.start("offline-resonance",1884);
    const auto other_deck=unchanged.save();
    reject([&]{registry.stage_units("base",1,patch);});
    reject([&]{registry.stage_units("future",2,patch);});
    reject([&]{registry.stage_units("",1,patch);});
    for(auto input:{"while true do end","io.open('a')","return 'support.1',{}","return 'support.1',{{}}"}) {
        auto bad=base;
        bad.support=input;
        reject([&]{registry.stage_units("bad",1,bad);});
    }
    for(const auto& pattern:{"\"BLUE\"","\"Cheer\"","\"MINOTAUR\"","\"GUARD\"","\"BlockDefense\""}) {
        auto bad=base;
        edit(bad.support,pattern,"\"NONE\"");
        reject([&]{registry.stage_units("bad",1,bad);});
    }
    reject([&]{registry.activate("bad");});
    registry.stage_units("v2",1,patch);
    check(registry.current()=="base","staging changed active version");
    registry.activate("v2");
    auto fresh=registry.create();
    check(fresh.restore(other_deck),"unrelated deck invalidated");
    check(!fresh.restore(checkpoint) && fresh.save()==other_deck,"incompatible restore");
    pause_cheer(fresh);
    const auto patched_save=fresh.save();
    const auto old_view=confirm(active,3000);
    const auto new_view=confirm(fresh,3500);
    check(old_view!=new_view,"new version had no effect");
    check(fresh.catalog("offline-support").find("力量 +1000")!=std::string::npos,"catalog not pinned");
    registry.activate("base");
    auto restored=registry.resume(patched_save);
    check(restored && confirm(*restored,3500)==new_view,"rollback lost in-progress game");
    auto next=registry.create();
    check(next.restore(checkpoint) && confirm(next,3000)==old_view,"rollback changed base");
    // Reconstruct a registry from authenticated sources only. Losing an old
    // module must never cause silent replay under the current rules.
    RulePacks restarted;
    restarted.stage_units("v2",1,patch);
    restarted.activate("v2");
    check(!restarted.resume(checkpoint),"missing dependency not detected");
    restarted.stage_units("base",1,base);
    auto pinned=restarted.resume(checkpoint);
    check(pinned && confirm(*pinned,3000)==old_view && restarted.current()=="v2","resume after restart");
    check(!restarted.resume(checkpoint+"1"),"accepted modified snapshot");
    // Actual P3 Android save with a pending discard after an optional draw.
    const std::string old_android="OH2 12280424991891879851 16070217820209494134 2042806585 15 16 1 1001 0 1 39 0 1 27 0 1 46 1 39 1 6 1 46 1 1005 1 33 1 6 1 36 1 1008 10956807820871711010";
    auto previous=restarted.resume(old_android);
    check(previous && previous->view().find("\"step\":\"echo-discard\"")!=std::string::npos,"P3 save regression");
    auto resonance_patch=base;
    edit(resonance_patch.resonance,"true, false, 2, 0, 0","true, false, 3, 0, 0");
    Session changed(resonance_patch);
    check(!changed.restore(old_android) && changed.restore(checkpoint),"per-preset fingerprint");
}
}

int main(int argc,char** argv) {
    try {
        auto base=UnitSources::bundled();
        auto patch=base;
        edit(patch.support,"\"Cheer\", 500, 1","\"Cheer\", 1000, 1");
        edit(patch.support,"力量 +500","力量 +1000");
        if(argc==3) {
            auto disk=read_units(argv[1]),update=read_units(argv[2]);
            check(disk.resonance==base.resonance && disk.support==base.support &&
                  update.resonance==patch.resonance && update.support==patch.support,"staged bytes differ");
            exercise(disk,update);
        } else exercise(base,patch);
        std::cout<<"PASS unit update at pending discard, old 3000 / new 3500, restored P3, restart, missing module and rollback\n";
        return 0;
    } catch(const std::exception& e) {
        std::cerr<<"FAIL "<<e.what()<<"\n";
        return 1;
    }
}
