#include <overheat/packs.hpp>
#include "rules.hpp"
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
using namespace overheat;

namespace {
void check(bool ok) { if(!ok) throw std::runtime_error("pack isolation failed"); }
template<class F> void reject(F operation) {
    try {operation();} catch(const std::invalid_argument&) {return;}
    throw std::runtime_error("accepted invalid pack");
}
std::string read(const char* filename) {
    std::ifstream input(filename,std::ios::binary);
    if(!input) throw std::runtime_error("pack file unavailable");
    std::string source{std::istreambuf_iterator<char>{input},{}};
    check(source.size()<=16384);
    return source;
}
void replace(std::string& text,const std::string& from,const std::string& to) {
    text.replace(text.find(from),from.size(),to);
}
} // namespace

int main(int argc,char** argv) {
    try {
        const std::string initial(Rules::version);
        const std::string original=argc==3?read(argv[1]):std::string(Rules::embeddedSource());
        auto patch=original;
        const auto updated=initial+"-test";
        replace(patch,"\""+initial+"\"","\""+updated+"\"");
        // A deliberately different, test-only rule: item selection becomes mandatory.
        replace(patch,"\"PickItem\", 0, 1","\"PickItem\", 1, 1");
        if(argc==3) check(read(argv[2])==patch);
        RulePacks registry;
        reject([&]{registry.create();});
        registry.stage(initial,1,original);
        registry.activate(initial);
        auto in_progress=registry.create();
        in_progress.start("apprentice",123);
        check(in_progress.apply(1,{}).find("\"min\":0")!=std::string::npos);
        check(in_progress.apply(2,{48}).find("\"step\":\"order\"")!=std::string::npos);
        const auto checkpoint=in_progress.save();
        reject([&]{ registry.stage(updated,2,patch); });
        reject([&]{ registry.stage(initial,1,original+" "); });
        reject([&]{ registry.stage(updated,1,"while true do end"); });
        reject([&]{ registry.activate(updated); });
        registry.stage(updated,1,patch);
        check(registry.current()==initial);
        registry.activate(updated);
        auto fresh=registry.create();
        fresh.start("apprentice",123);
        check(fresh.apply(1,{}).find("\"min\":1")!=std::string::npos);
        check(!fresh.restore(checkpoint));
        const auto end=in_progress.apply(3,{49,50});
        check(end.find("\"done\":true")!=std::string::npos);
        auto resumed=registry.open(initial);
        check(resumed.restore(checkpoint) && resumed.apply(3,{49,50})==end);
        registry.activate(initial);
        auto rolled_back=registry.create();
        check(rolled_back.restore(checkpoint));
        check(fresh.view().find("\"min\":1")!=std::string::npos);
        std::cout<<"PASS staged Lua update at Apprentice reorder, active and resumed games pinned, new behavior, rollback, incompatible/unknown/reused versions rejected\n";
        return 0;
    } catch(const std::exception& e) {
        std::cerr<<"FAIL "<<e.what()<<'\n';
        return 1;
    }
}
