#pragma once
#include "session.hpp"
#include <map>
#include <stdexcept>
#include <utility>

namespace overheat {

// Single-owner catalog. The installer authenticates the exact payload before
// handing it here. Existing sessions own compiled rules and never consult this
// catalog when applying a move. Retain old entries while saves reference them.
class RulePacks {
    std::map<std::string,std::string> releases_;
    std::string current_;
public:
    static constexpr unsigned api = 1;
    const std::string& current() const noexcept { return current_; }

    void stage(const std::string& version, unsigned required_api, const std::string& source) {
        if(required_api!=api) throw std::invalid_argument("Incompatible rules API");
        auto found=releases_.find(version);
        if(found!=releases_.end()) {
            if(found->second!=source) throw std::invalid_argument("Rule version already bound");
            return;
        }
        Session candidate(source,version);
        releases_.emplace(version,source);
    }
    void activate(const std::string& version) {
        if(!releases_.count(version)) throw std::invalid_argument("Missing rule version");
        current_=version;
    }
    Session create() const { return open(current_); }
    Session open(const std::string& version) const {
        const auto it=releases_.find(version);
        if(it==releases_.end()) throw std::invalid_argument("Missing rule version");
        return Session(it->second,version);
    }
};
} // namespace overheat
