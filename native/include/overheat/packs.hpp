#pragma once
#include "session.hpp"
#include <map>
#include <optional>
#include <stdexcept>
#include <utility>

namespace overheat {

// Single-owner catalog. The installer authenticates the exact payload before
// handing it here. Existing sessions own compiled rules and never consult this
// catalog when applying a move. Retain old entries while saves reference them.
class RulePacks {
    struct Release {
        std::string core;
        std::optional<UnitSources> units;
    };
    std::map<std::string,Release> releases_;
    std::string current_;
public:
    static constexpr unsigned api = 1;
    const std::string& current() const noexcept { return current_; }

    void stage(const std::string& version, unsigned required_api, const std::string& source) {
        if(required_api!=api) throw std::invalid_argument("Incompatible rules API");
        auto found=releases_.find(version);
        if(found!=releases_.end()) {
            if(found->second.units || found->second.core!=source) throw std::invalid_argument("Rule version already bound");
            return;
        }
        Session candidate(source,version);
        releases_.emplace(version,Release{source,{}});
    }
    // One authenticated payload contains both modules. Never combine a newly
    // received support table with an unverified local resonance table.
    void stage_units(const std::string& version,unsigned required_api,const UnitSources& sources) {
        if(required_api!=api || version.empty() || version.size()>64)
            throw std::invalid_argument("Incompatible unit release");
        auto found=releases_.find(version);
        if(found!=releases_.end()) {
            const auto& bound=found->second.units;
            if(!bound || bound->resonance!=sources.resonance || bound->support!=sources.support)
                throw std::invalid_argument("Unit version already bound");
            return;
        }
        Session candidate(sources);
        releases_.emplace(version,Release{{},sources});
    }
    void activate(const std::string& version) {
        if(!releases_.count(version)) throw std::invalid_argument("Missing rule version");
        current_=version;
    }
    Session create() const { return open(current_); }
    Session open(const std::string& version) const {
        const auto it=releases_.find(version);
        if(it==releases_.end()) throw std::invalid_argument("Missing rule version");
        if(it->second.units) return Session(*it->second.units);
        return Session(it->second.core,version);
    }
    // Re-register retained, reauthenticated versions on restart. Prefer the
    // active version if the changed module was irrelevant to this deck.
    std::optional<Session> resume(const std::string& snapshot) const {
        if(!current_.empty()) {
            Session live=create();
            if(live.restore(snapshot)) return live;
        }
        for(const auto& entry:releases_) if(entry.first!=current_) {
            Session old=open(entry.first);
            if(old.restore(snapshot)) return old;
        }
        return std::nullopt;
    }
};
} // namespace overheat
