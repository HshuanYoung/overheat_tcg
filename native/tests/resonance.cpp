#include <overheat/session.hpp>
#include <overheat/share.hpp>
#include <algorithm>
#include "duel.hpp"
#include <iostream>
#include <stdexcept>

using namespace overheat;
using namespace overheat::core;
void check_resonance_cases();

namespace {
void check(bool ok,const char* message) {
    if(!ok) throw std::runtime_error(message);
}

void check_save_points() {
    const Rules rules;
    Duel oracle(1884,Preset::Resonance);
    Session session;
    const auto initial=session.start("offline-resonance",1884);
    const auto snapshot=session.save();
    for(std::size_t i=0;i<scenarios.size();++i) {
        const auto catalog=session.catalog(std::string(scenarios[i]));
        check(catalog==Duel(7,static_cast<Preset>(i)).catalog(),"catalog changed with seed");
        check(catalog.find("\"id\":")==std::string::npos,"catalog exposes instances");
        Duel deck(7,static_cast<Preset>(i));
        DeckRefs refs;
        for(Id id=1;id<=50;++id) refs.push_back(deck.face(id).printing);
        std::sort(refs.begin(),refs.end());
        auto code=session.share_code(std::string(scenarios[i]));
        check(decode_deck(code)==refs && validate_deck(refs)==DeckIssue::None,"wrong shared presets");
        std::cout<<scenarios[i]<<" "<<code<<"\n";
    }
    check(session.share_code("invalid").empty() && session.catalog("invalid")=="[]" &&
          session.save()==snapshot && session.view()==initial,"reading other decks changed session");
    auto act=[&](Selection ids,Phase after) {
        auto view=session.apply(oracle.revision,ids);
        oracle.apply(rules,ids);
        check(oracle.phase==after && view==oracle.view(rules),"unexpected choice or snapshot");
        Session resumed;
        check(resumed.restore(session.save()) && resumed.view()==view,"resume failed");
        session=std::move(resumed);
    };
    auto refuse=[&](Selection ids) {
        const auto prior=session.save();
        session.apply(oracle.revision,ids);
        check(session.save()==prior && session.view()==oracle.view(rules),"illegal action committed");
    };
    act({First},Phase::Swap);
    act({},Phase::Main);
    act({6},Phase::Crystal);
    act({5},Phase::Main);
    const auto paid=oracle.sides[0].grave;
    act({6},Phase::Effect);
    refuse({}); refuse({5,5}); refuse({8}); refuse({55});
    act({Cancel},Phase::Main);
    check(oracle.sides[0].grave==paid && has(oracle.offer(rules).options,6),"cancel spent a use");
    act({6},Phase::Effect);
    act({5},Phase::Echo);
    refuse({Cancel}); refuse({});
    act({Accept},Phase::EchoDiscard);
    refuse({}); refuse({5}); refuse({6}); refuse({Pass}); refuse({Cancel});
    act({4},Phase::Main);
    check(!has(oracle.offer(rules).options,6) && oracle.status[5].exiled_by==6,"effect source lost");
    act({8},Phase::Tap);
    act({},Phase::Main);
    act({8},Phase::Effect);
    refuse({4});
    act({},Phase::Main);
    check(oracle.sides[0].grave.size()==2 && oracle.sides[1].grave.size()==1,"mill order lost");
    std::cout<<"PASS separate catalogs, cancel, invalid actions, save and resume at every effect step\n";
}
}

int main() {
    try {
        check_resonance_cases();
        check_save_points();
        return 0;
    } catch(const std::exception& e) {
        std::cerr<<"FAIL "<<e.what()<<"\n";
        return 1;
    }
}
