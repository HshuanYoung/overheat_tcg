#include <overheat/session.hpp>
#include <overheat/share.hpp>
#include "battle.hpp"
#include "duel.hpp"
#include "plain.hpp"
#include "resonance.hpp"
#include "support.hpp"
#include <algorithm>
#include <optional>
#include <locale>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <type_traits>

namespace overheat {
namespace {
using namespace core;
// Stable fingerprint for accidental damage and cross-pack mismatches, not a signature.
std::uint64_t fingerprint(std::string_view bytes) {
    std::uint64_t hash = 14695981039346656037ull;
    for (unsigned char ch:bytes) { hash^=ch; hash*=1099511628211ull; }
    return hash;
}
} // namespace
std::string core::quote_json(std::string_view raw) {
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
namespace {
std::string quote(std::string_view raw) {return quote_json(raw);}
template<std::size_t N>
std::string deck_id(const StarterCard (&cards)[N],std::string_view extra={}) {
    // Bump when an engine or AI change would alter an accepted replay.
    std::string contents="offline-core-1/local-ai-1|";
    for(const auto& c:cards) {
        for(auto field:{c.ref,c.name,c.color,c.faction,c.type,c.effect}) {
            contents+=field; contents+='|';
        }
        for(int n:{c.cost,c.color_req,c.power,c.damage,c.count,int(c.feijing)})
            contents+=std::to_string(n)+" ";
    }
    contents+=extra;
    return std::to_string(fingerprint(contents));
}
std::optional<Preset> preset_for(std::string_view name) {
    for(std::size_t i=0;i<scenarios.size();++i)
        if(scenarios[i]==name) return static_cast<Preset>(i);
    return std::nullopt;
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
    UnitRules units;
    std::array<std::string,scenarios.size()> keys;
    Battle battle{"mulligan",7};
    std::optional<Duel> duel;

    State(std::string_view source,std::string_view version,const UnitSources* hot=nullptr)
        : rules(source,version),pack(fingerprint(source)),
          units(hot?bind_units(hot->resonance,hot->support):embedded_units()) {
        static const std::array<std::string,scenarios.size()> base={
            deck_id(starter),deck_id(plain),deck_id(resonance,ability_source()),deck_id(support,support_source())
        };
        keys=base;
        if(hot) {
            keys[static_cast<int>(Preset::Resonance)]=deck_id(resonance,hot->resonance);
            keys[static_cast<int>(Preset::Support)]=deck_id(support,hot->support);
        }
    }

    // The controlled initial fixtures can be reconstructed from the seed.
    // Store accepted inputs, never Lua closures, UI timers, or a deserialized VM.
    template<class Game>
    std::string encode(const Game& b) const {
        std::string data;
        if constexpr (std::is_same_v<Game,Duel>) {
            data="OH2 "+std::to_string(pack)+" "+keys[static_cast<int>(b.preset())];
        } else data="OH1 "+std::to_string(pack)+" "+b.scenario;
        data+=" "+std::to_string(b.seed)+
            " "+std::to_string(b.history.size());
        if constexpr (std::is_same_v<Game,Duel>) data+=" "+std::to_string(b.revision);
        for (const auto& ids:b.history) {
            data+=" "+std::to_string(ids.size());
            for (Id id:ids) data+=" "+std::to_string(id);
        }
        return data+" "+std::to_string(fingerprint(data));
    }
    std::string view(std::string_view error={}) const {
        return duel ? duel->view(rules,error) : render(battle,rules,error);
    }
};
Session::Session():state_(std::make_unique<State>(Rules::embeddedSource(),Rules::version)) {}
UnitSources UnitSources::bundled() { return {std::string(ability_source()),std::string(support_source())}; }
UnitSources UnitSources::decode(std::string_view bytes) {
    // OHU1, two big-endian uint16 lengths, then both exact UTF-8 sources.
    if(bytes.size()<8 || bytes.substr(0,4)!="OHU1") throw std::invalid_argument("Invalid unit bundle");
    auto length=[&](unsigned offset) {
        return (static_cast<unsigned char>(bytes[offset])<<8) | static_cast<unsigned char>(bytes[offset+1]);
    };
    const int a=length(4),b=length(6);
    if(!a || !b || a>16384 || b>16384 || bytes.size()!=static_cast<std::size_t>(8+a+b))
        throw std::invalid_argument("Invalid unit bundle lengths");
    return {std::string(bytes.substr(8,a)),std::string(bytes.substr(8+a,b))};
}
Session::Session(const UnitSources& units)
    :state_(std::make_unique<State>(Rules::embeddedSource(),Rules::version,&units)) {}
Session::Session(const std::string& source,const std::string& version)
    :state_(std::make_unique<State>(source,version)) {}
Session::~Session() = default;
Session::Session(Session&&) noexcept = default;
Session& Session::operator=(Session&&) noexcept = default;

std::string Session::start(const std::string& scenario,std::uint32_t seed) {
    try {
        if(auto preset=preset_for(scenario)) {
            Duel next(seed,*preset,state_->units);
            auto snapshot=next.view(state_->rules);
            state_->duel=std::move(next);
            return snapshot;
        }
        Battle next(scenario,seed);
        auto snapshot=render(next,state_->rules);
        state_->battle=std::move(next);
        state_->duel.reset();
        return snapshot;
    } catch (const std::exception& error) {
        return state_->view(error.what());
    }
}
std::string Session::view() const { return state_->view(); }
std::string Session::catalog(const std::string& scenario) const {
    if(auto preset=preset_for(scenario)) return Duel(1,*preset,state_->units).catalog();
    return "[]";
}
std::string Session::share_code(const std::string& scenario) const {
    const auto preset=preset_for(scenario);
    if(!preset) return {};
    const Duel deck(1,*preset);
    DeckRefs cards;
    for(Id id=1;id<=50;++id) cards.emplace_back(deck.face(id).printing);
    if(validate_deck(cards)!=DeckIssue::None) return {};
    return encode_deck(cards);
}
std::string Session::apply(std::uint32_t revision,const std::vector<std::uint32_t>& ids) {
    if (revision!=(state_->duel?state_->duel->revision:state_->battle.revision))
        return state_->view("这次选择已失效");
    try {
        if(state_->duel) {
            Duel next=*state_->duel;
            next.apply(state_->rules,ids);
            auto snapshot=next.view(state_->rules);
            state_->duel=std::move(next);
            return snapshot;
        }
        Battle next=state_->battle;
        next.apply(state_->rules,ids);
        auto snapshot=render(next,state_->rules);
        state_->battle=std::move(next);
        return snapshot;
    } catch (const std::exception& error) {
        return state_->view(error.what());
    }
}
std::string Session::save() const {
    return state_->duel?state_->encode(*state_->duel):state_->encode(state_->battle);
}
bool Session::restore(const std::string& snapshot) {
    if (snapshot.empty() || snapshot.size()>65536) return false;
    try {
        std::istringstream in(snapshot);
        in.imbue(std::locale::classic());
        std::string format, scenario;
        std::uint64_t pack;
        std::uint32_t seed, count;
        if (!(in>>format>>pack>>scenario>>seed>>count) || pack!=state_->pack) return false;
        if(format=="OH2") {
            std::uint32_t revision;
            const auto& keys=state_->keys;
            auto found=std::find(keys.begin(),keys.end(),scenario);
            if(count>4096 || found==keys.end() ||
               !(in>>revision) || revision<=count || revision==UINT32_MAX) return false;
            Duel next(seed,static_cast<Preset>(found-keys.begin()),state_->units);
            for(std::uint32_t i=0;i<count;++i) {
                unsigned n;
                if(!(in>>n) || n>8) return false;
                Selection ids(n);
                for(auto& id:ids) if(!(in>>id)) return false;
                next.apply(state_->rules,ids);
            }
            next.revision=revision;
            if(state_->encode(next)!=snapshot) return false;
            state_->duel=std::move(next);
            return true;
        }
        if(format!="OH1" || count>6) return false;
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
        state_->duel.reset();
        return true;
    } catch (const std::exception&) { return false; }
}
} // namespace overheat
