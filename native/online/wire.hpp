#pragma once

#include <json.hpp>
#include <overheat/share.hpp>

#include <algorithm>
#include <cmath>
#include <string>
#include <string_view>

namespace overheat::online {
using Json = nlohmann::json;
using std::string;
struct Rejected {
    const char* code;
    const char* message;
};

inline void require(bool valid, const char* code = "BAD_REQUEST", const char* message = "请求格式错误") {
    if (!valid) throw Rejected{code, message};
}

inline Json parse(const std::string_view text) {
    require(text.size() <= 2 * 1024 * 1024);
    auto value = Json::parse(text, [](int depth, Json::parse_event_t, Json&) {
        require(depth <= 48);
        return true;
    });
    require(value.is_object());
    return value;
}

inline string str(const Json& obj, const char* key, std::size_t limit = 64) {
    const auto& v = obj.at(key);
    require(v.is_string());
    const auto& s = v.get_ref<const string&>();
    require(!s.empty() && s.size() <= limit);
    return s;
}

// Godot's JSON round trip can turn an integer into a floating point number.
inline int integer(const Json& v, int min = 0, int max = 100000000) {
    require(v.is_number());
    double x = v.get<double>();
    require(x >= min && x <= max && x == std::trunc(x));
    return static_cast<int>(x);
}

inline bool hex(const string& s) {
    return s.size() >= 32 && s.find_first_not_of("0123456789abcdef") == string::npos;
}

inline DeckRefs locked_deck(const Json& request) {
    try {
        auto cards = decode_deck(str(request, "code", 128));
        if (validate_deck(cards) == DeckIssue::None) return cards;
    } catch (const std::invalid_argument&) {}
    throw Rejected{"DECK", "牌组分享码无效或不符合构筑规则"};
}

inline Json action(const Json& msg) {
    const auto& ids = msg.at("ids");
    require(ids.is_array() && ids.size() <= 128);
    Json clean = Json::array();
    for (const auto& id : ids) clean.push_back(integer(id));
    return {{"op","act"}, {"revision",integer(msg.at("revision"), 1)}, {"ids",std::move(clean)}};
}

// A friend host is trusted to adjudicate, never to route recipients. Refuse to
// relay raw sessions, an unprojected hand, or menu data to a waiting seat.
inline void check_publication(const Json& views, bool open) {
    require(views.is_array() && views.size() == 3);
    const auto& first = views.at(0);
    const int actor = integer(first.at("rawActor"), 0, 1);
    const int winner = integer(first.at("rawWinner"), -1, 1);
    const bool done = first.at("done").get<bool>();
    require(done || winner == -1);
    const auto rev = integer(first.at("revision"), 1);
    for (int seat = 0; seat < 3; ++seat) {
        const auto& view = views.at(seat);
        require(view.at("scenario") == "full" && view.at("revision") == rev &&
                view.at("rawActor") == actor && view.at("rawWinner") == winner &&
                view.at("done") == done && view.at("reason") == first.at("reason") &&
                view.at("error") == "");
        for (auto field : {"save","game","deck","seed","rng","opponent","history","entries"})
            require(!view.contains(field));
        const auto& players = view.at("players");
        require(players.is_array() && players.size() == 2);
        for (int i = 0; i < 2; ++i) {
            const auto& p = players.at(i);
            require(!p.contains("deck") && !p.contains("erosionBack"));
            // Older hosts only send the count. New hosts also project the
            // inspectable faces of erosion cards while keeping them face down.
            if (p.contains("back")) {
                const auto& back = p.at("back");
                require(back.is_array() && back.size() == static_cast<std::size_t>(integer(p.at("back_count"), 0, 10)));
                for (const auto& card : back) {
                    require(card.at("zone") == "back" && card.at("faceDown") == true &&
                            card.at("owner") == i && card.at("ref").is_string() && !card.contains("gamecardId"));
                }
            }
            const auto& hand = p.at("hand");
            require(hand.is_array());
            if (seat == 2 ? !open : i == 1) require(hand.empty());
        }
        if (seat != actor || done) {
            for (auto field : {"options","buttons","suggested"})
                require(view.at(field).is_array() && view.at(field).empty());
            require(!view.contains("pending") || view.at("pending").is_null());
        }
    }
}
} // namespace overheat::online
