#include <overheat/session.hpp>
#include "battle.hpp"
#include <locale>
#include <sstream>
#include <stdexcept>
#include <string_view>

namespace overheat {
namespace {
using namespace core;
// Stable fingerprint for accidental damage and cross-pack mismatches, not a signature.
std::uint64_t fingerprint(std::string_view bytes) {
    std::uint64_t hash = 14695981039346656037ull;
    for (unsigned char ch:bytes) { hash^=ch; hash*=1099511628211ull; }
    return hash;
}
std::string quote(std::string_view raw) {
    std::string out="\"";
    for (unsigned char c: raw) {
        if(c=='"' || c=='\\') out.push_back('\\');
        if(c<32) {
            constexpr char digits[]="0123456789abcdef";
            out+="\\u00";
            out+=digits[c>>4]; out+=digits[c&15];
        } else out+=static_cast<char>(c);
    }
    return out+'"';
}
std::string cards(const Zone& zone, const Battle& b) {
    std::string out="[";
    for (const auto& c:zone) {
        if (out.size()>1) out+=',';
        const auto where = find(b.hand,c.id) ? "hand" : find(b.units,c.id) ? "unit" :
            find(b.opposing,c.id) ? "opponent" : find(b.grave,c.id) ? "grave" :
            find(b.erosion,c.id) ? "erosion" : find(b.exile,c.id) ? "exile" : "deck";
        out+="{\"id\":"+std::to_string(c.id)+",\"ref\":"+quote(c.ref)+",\"name\":"+quote(c.name)+
            ",\"power\":"+std::to_string(c.power)+",\"damage\":"+std::to_string(c.damage)+
            ",\"zone\":"+quote(where)+"}";
    }
    return out+"]";
}
std::string render(const Battle& b, const Rules& rules, std::string_view error={}) {
    const auto p=b.prompt(rules);
    std::string events="[";
    for (const auto& event:b.events) {
        if (events.size()>1) events+=',';
        events+=quote(event);
    }
    Zone inspected;
    for (auto id:b.inspected) if (const auto* c=find(b.deck,id)) inspected.push_back(*c);
    return "{\"scenario\":"+quote(b.scenario)+",\"revision\":"+std::to_string(b.revision)+
        ",\"step\":"+quote(p.step)+",\"prompt\":"+quote(p.text)+",\"action\":"+quote(p.action)+
        ",\"min\":"+std::to_string(p.intent.min)+",\"max\":"+std::to_string(p.intent.max)+
        ",\"done\":"+(p.step=="done"?"true":"false")+",\"error\":"+quote(error)+
        ",\"hand\":"+cards(b.hand,b)+",\"units\":"+cards(b.units,b)+
        ",\"opposing\":"+cards(b.opposing,b)+",\"grave\":"+cards(b.grave,b)+
        ",\"exile\":"+cards(b.exile,b)+",\"inspected\":"+cards(inspected,b)+
        ",\"options\":"+cards(p.options,b)+",\"deck_count\":"+std::to_string(b.deck.size())+
        ",\"paid\":"+std::to_string(b.paid)+",\"events\":"+events+"]}";
}
} // namespace

struct Session::State {
    Rules rules;
    std::uint64_t pack;
    Battle battle{"mulligan",7};

    State(std::string_view source,std::string_view version)
        : rules(source,version),pack(fingerprint(source)) {}

    // The controlled initial fixtures can be reconstructed from the seed.
    // Store accepted inputs, never Lua closures, UI timers, or a deserialized VM.
    std::string encode(const Battle& b) const {
        std::string data="OH1 "+std::to_string(pack)+" "+b.scenario+" "+std::to_string(b.seed)+
            " "+std::to_string(b.history.size());
        for (const auto& ids:b.history) {
            data+=" "+std::to_string(ids.size());
            for (Id id:ids) data+=" "+std::to_string(id);
        }
        return data+" "+std::to_string(fingerprint(data));
    }
};
Session::Session():state_(std::make_unique<State>(Rules::embeddedSource(),Rules::version)) {}
Session::Session(const std::string& source,const std::string& version)
    :state_(std::make_unique<State>(source,version)) {}
Session::~Session() = default;
Session::Session(Session&&) noexcept = default;
Session& Session::operator=(Session&&) noexcept = default;

std::string Session::start(const std::string& scenario,std::uint32_t seed) {
    try {
        Battle next(scenario,seed);
        auto snapshot=render(next,state_->rules);
        state_->battle=std::move(next);
        return snapshot;
    } catch (const std::exception& error) {
        return render(state_->battle,state_->rules,error.what());
    }
}
std::string Session::view() const { return render(state_->battle,state_->rules); }
std::string Session::apply(std::uint32_t revision,const std::vector<std::uint32_t>& ids) {
    if (revision!=state_->battle.revision)
        return render(state_->battle,state_->rules,"这次选择已失效");
    try {
        Battle next=state_->battle;
        next.apply(state_->rules,ids);
        auto snapshot=render(next,state_->rules);
        state_->battle=std::move(next);
        return snapshot;
    } catch (const std::exception& error) {
        return render(state_->battle,state_->rules,error.what());
    }
}
std::string Session::save() const { return state_->encode(state_->battle); }
bool Session::restore(const std::string& snapshot) {
    if (snapshot.empty() || snapshot.size()>1024) return false;
    try {
        std::istringstream in(snapshot);
        in.imbue(std::locale::classic());
        std::string format, scenario;
        std::uint64_t pack;
        std::uint32_t seed, count;
        if (!(in>>format>>pack>>scenario>>seed>>count) || format!="OH1" ||
            pack!=state_->pack || count>6) return false;
        Battle next(scenario,seed);
        for (std::uint32_t i=0;i<count;++i) {
            unsigned n;
            if (!(in>>n) || n>4) return false;
            Selection ids(n);
            for (auto& id:ids) if (!(in>>id)) return false;
            next.apply(state_->rules,ids);
        }
        if (state_->encode(next)!=snapshot) return false;
        state_->battle=std::move(next);
        return true;
    } catch (const std::exception&) { return false; }
}
} // namespace overheat
