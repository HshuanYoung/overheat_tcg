#include "duel.hpp"
#include <overheat/session.hpp>
#include <algorithm>
#include <iostream>
#include <stdexcept>
#include <string>
using namespace overheat;
using namespace overheat::core;
void check_duel_cases();

namespace {
void check(bool ok,const std::string& msg) {
    if(!ok) throw std::runtime_error(msg);
}

void trace(const Rules& rules,std::uint32_t seed,Id first,Preset preset) {
    Duel game(seed,preset);
    for(int n=0;n<1500;++n) {
        auto line=game.view(rules);
        if(!n && first==Second) {
            const auto pos=line.find("\"suggested\":[1001]");
            check(pos!=std::string::npos,"order missing");
            line.replace(pos,std::string("\"suggested\":[1001]").size(),"\"suggested\":[1002]");
        }
        std::cout<<line<<'\n';
        if(game.done()) return;
        game.apply(rules,n?game.suggest(game.offer(rules)):Selection{first});
    }
    throw std::runtime_error("trace did not terminate");
}

void check_recovery(const Rules& rules,Id first,Preset preset=Preset::Starter) {
    Duel oracle(1729,preset);
    Session session;
    check(session.start(std::string(scenarios[static_cast<int>(preset)]),1729)==oracle.view(rules),"start");
    int count=0;
    while(!oracle.done()) {
        check(++count<1000,"end of game");
        auto revision=oracle.revision;
        auto move=oracle.phase==Phase::Order?Selection{first}:oracle.suggest(oracle.offer(rules));
        const auto old=session.save();
        const auto view=session.view();
        check(view.find("\"seed\":")==std::string::npos && view.find("\"deck\":")==std::string::npos &&
              view.find("\"rng\":")==std::string::npos,"sensitive fields in view");
        check(!session.restore(old+"1") && session.save()==old,"corrupt save");
        session.apply(revision,{99,99});
        check(session.view()==view && session.save()==old,"invalid action mutated state");
        oracle.apply(rules,move);
        const auto next=session.apply(revision,move);
        check(oracle.view(rules)==next,"engine / public session divergence");
        session.apply(revision,move);
        check(next==session.view(),"duplicate command");
        Session restored;
        check(restored.restore(session.save()) && restored.view()==next,"fresh process restore");
        check(restored.restore(old) && restored.apply(revision,move)==next,"replayed input");
    }
    const auto done=session.save();
    session.apply(oracle.revision,{Surrender});
    check(session.save()==done,"changed winner after game");
    Session other(std::string(Rules::embeddedSource())+"\n-- other",std::string(Rules::version));
    check(!other.restore(done),"foreign rules");
    session.start("ambush",3);
    check(session.restore(done) && session.view()==oracle.view(rules),"switch mode");
    session.start("offline",7);
    session.apply(1,{Surrender});
    check(session.view().find("\"winner\":1")!=std::string::npos,"surrender");
    check(session.start("offline",7)==Duel(7).view(rules),"rematch");
}

void check_cancel_loops() {
    Session live, restored;
    live.start("offline",7);
    live.apply(1,{Second});
    live.apply(2,{});
    const auto original=live.save();
    for(std::uint32_t i=0;i<2050;++i) {
        live.apply(3+2*i,{Fight});
        live.apply(4+2*i,{Return});
    }
    const auto snapshot=live.save();
    check(snapshot.size()<original.size()+10 && live.view().find("\"revision\":4103,")!=std::string::npos,"unbounded menu history");
    check(restored.restore(snapshot) && live.view()==restored.view(),"long session recovery");
    restored.apply(3,{End});
    check(restored.save()==snapshot,"stale input after recovery");
}

void simulation(const Rules& rules,int pairs,Preset preset=Preset::Starter) {
    int actions=0, longest=0, wins=0;
    std::array<int,static_cast<int>(Phase::Skills)+1> seen{};
    std::uint64_t digest=14695981039346656037ull;
    for(int i=0;i<pairs*2;++i) {
        Duel game(static_cast<std::uint32_t>(i/2)*2654435761u,preset);
        try {
            int n=0;
            while(!game.done()) {
                check(++n<1500 && game.turn<=100,"duel did not terminate");
                auto q=game.offer(rules);
                Selection move=game.phase==Phase::Order ? Selection{(i%2)?Second:First} : game.suggest(q);
                ++seen[static_cast<int>(game.phase)];
                if(game.phase==Phase::Swap && i%5==0) {
                    move.clear();
                    for(int j=0;j<4;++j) if((i/2)&(1<<j)) move.push_back(q.options[j]);
                }
                for(Id id:move) digest=(digest^id)*1099511628211ull;
                game.apply(rules,move);
                ++actions;
            }
            wins+=(game.winner==0);
            longest=std::max(longest,game.turn);
            for(unsigned char c:game.view(rules)) digest=(digest^c)*1099511628211ull;
        } catch (const std::exception& e) {
            throw std::runtime_error("seed "+std::to_string(game.seed)+", revision "+
                std::to_string(game.revision)+" "+game.offer(rules).step+" "+e.what());
        }
    }
    check(wins>0 && wins<2*pairs,"no win/loss variation");
    std::cout<<"PASS "<<2*pairs<<" duels, "<<actions<<" decisions, "<<wins<<" wins, max "<<longest<<" turns, digest "<<digest<<"\n";
    std::cout<<"phase counts:";
    for(int n:seen) std::cout<<' '<<n;
    std::cout<<'\n';
}
} // namespace

int main(int argc,char** argv) {
    try {
        const Rules rules;
        if(argc==4 && (std::string(argv[1])=="--trace" || std::string(argv[1])=="--trace-plain" ||
                        std::string(argv[1])=="--trace-resonance" || std::string(argv[1])=="--trace-support")) {
            trace(rules,static_cast<std::uint32_t>(std::stoul(argv[2])),std::string(argv[3])=="second"?Second:First,
                std::string(argv[1])=="--trace-support"?Preset::Support:
                std::string(argv[1])=="--trace-resonance"?Preset::Resonance:
                std::string(argv[1])=="--trace-plain"?Preset::Plain:Preset::Starter);
            return 0;
        }
        if(argc>=2 && (std::string(argv[1])=="--resonance" || std::string(argv[1])=="--support")) {
            auto preset=std::string(argv[1])=="--support"?Preset::Support:Preset::Resonance;
            check_recovery(rules,First,preset);
            check_recovery(rules,Second,preset);
            simulation(rules,argc==3 && std::string(argv[2])=="--full"?500:32,preset);
            return 0;
        }
        check_duel_cases();
        check_cancel_loops();
        check_recovery(rules,First);
        check_recovery(rules,Second);
        std::cout<<"PASS full session replay, undo, invalid and duplicate input, rematch\n";
        simulation(rules,argc==2 && std::string(argv[1])=="--full"?500:32);
        return 0;
    } catch(const std::exception& error) {
        std::cerr<<"FAIL "<<error.what()<<"\n";
        return 1;
    }
}
