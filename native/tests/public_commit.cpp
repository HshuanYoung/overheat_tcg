#include <overheat/full.hpp>
#include "wire.hpp"

#include <array>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using overheat::FullSession;
using overheat::online::Json;
using overheat::online::parse;
using Views = std::array<Json, 2>;

void check(bool condition, const char* what) {
    if (!condition) throw std::runtime_error(what);
}

std::string save(FullSession& duel) {
    auto data = duel.dispatch(R"({"op":"save"})");
    check(data.find("\"packVersion\"") != std::string::npos, "missing snapshot");
    return data;
}

Views compare(FullSession& reference, FullSession& server, int first, bool snapshot) {
    const auto before = snapshot ? save(reference) : std::string{};
    if (snapshot) check(save(server) == before, "different private state before projection");
    Views views;
    for (int i : {0, 1}) {
        views[i] = parse(reference.dispatch(Json{{"op","project"},{"seat",i}}.dump()));
    }
    // Reversed seat order and a repeated read must not change actor controls,
    // card numbering or the random stream.
    for (int i : {first, 1-first, first}) {
        const auto v = parse(server.project_public(i));
        check(v == views[i] && v.at("error") == "", "seat projection differs");
        check(v.at("players").at(1).at("hand").empty(), "opponent hand revealed");
        for (const char* key : {"game","save","deck","history","seed","rng","entries"})
            check(!v.contains(key), "private field in public view");
        if (v.at("rawActor") != i || v.at("done") == true) {
            check(v.at("options").empty() && v.at("buttons").empty() &&
                  v.at("suggested").empty() && v.at("pending").is_null(),
                  "controls leaked to a waiting seat");
        }
    }
    if (snapshot) check(save(server) == before && save(reference) == before,
                        "projection mutated private state");
    return views;
}

void hidden_choice(FullSession& reference, FullSession& server, Json fixture) {
    // Set up a private query via the standard trusted resume path only.
    // Both seats can inspect face-down erosion. Face-down exile stays
    // private to its owner, even when the opponent must choose a card.
    fixture["op"] = "resume";
    fixture.erase("error");
    auto& state = fixture.at("save");
    state.at("events").push_back("PRIVATE_LOG");
    auto& game = state.at("game");
    auto& b = game.at("players").at("B");
    auto& deck = b.at("deck");
    auto source = deck.back();
    deck.erase(deck.end()-1);
    source["gamecardId"] = "PRIVATE_BACK";
    source["cardlocation"] = "EROSION_BACK";
    source["displayState"] = "BACK_UPRIGHT";
    b.at("erosionBack").at(0) = source;
    auto exile = deck.back();
    deck.erase(deck.end()-1);
    exile["gamecardId"] = "PRIVATE_EXILE";
    exile["cardlocation"] = "EXILE";
    exile["displayState"] = "FRONT_FACEDOWN";
    b.at("exile").push_back(exile);
    game["counterStack"] = Json::array({{{"ownerUid","B"},{"type","EFFECT"},{"card",source}},
                                        {{"ownerUid","B"},{"type","EFFECT"},{"card",exile}}});
    game["pendingQuery"] = {
        {"id","PRIVATE_QUERY"},{"type","SELECT_CARD"},{"playerUid","A"},{"callbackKey","TEST"},
        {"minSelections",1},{"maxSelections",1},
        {"options",Json::array({{{"card",exile},{"id","PRIVATE_EXILE"},{"isMine",false},
                                 {"label","PRIVATE_LABEL"},{"detail","PRIVATE_DETAIL"}},
                                {{"card",source},{"id","PRIVATE_BACK"},{"isMine",false},
                                 {"label","PRIVATE_LABEL"},{"detail","PRIVATE_DETAIL"}}})}
    };
    const auto command = fixture.dump();
    const auto raw = parse(reference.dispatch(command));
    check(raw.at("error") == "" && raw.at("step") == "query" && !raw.at("chain").empty(),
          "hidden source fixture failed");
    check(parse(server.dispatch(command)) == raw, "ordinary resume differs after public commits");
    const auto views = compare(reference, server, 1, true);
    for (int seat : {0, 1}) {
        const auto& view = views[seat];
        check(view.at("chain").empty() && view.dump().find("PRIVATE_") == std::string::npos,
              "hidden source or history leaked");
        const auto& back = view.at("players").at(1-seat).at("back").at(0);
        check(back.at("faceDown") == true && back.at("ref") == source.at("id"),
              "face-down erosion cannot be inspected");
    }
    const auto& choices = views[0].at("options");
    check(choices.size() == 2 && choices[0].at("cardId") == 0 && choices[0].at("ref") == "" &&
          choices[0].at("uniqueId") == "" && choices[0].at("type") == "CHOICE" &&
          choices[0].at("id") == raw.at("options")[0].at("id"), "hidden choice lost its command");
    const auto& opponent = views[0].at("players").at(1);
    check(opponent.at("exile").at(0).at("ref") == "", "face-down exile revealed");
    check(choices[1].at("id") == raw.at("options")[1].at("id") && choices[1].at("faceDown") == true &&
          choices[1].at("cardId") == opponent.at("back").at(0).at("id") &&
          choices[1].at("ref") == source.at("id"), "erosion choice lost its card or command");
}

void test() {
    FullSession reference, server, other;
    const auto deck = overheat::decode_deck("GihIjIjYGTovnjmfgpP_JeoLo_uA");
    const auto opponent = overheat::decode_deck("GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw");
    Json opening = {{"op","start"},{"auto",false},{"order","second"},{"seed",19},
                    {"deck",deck},{"opponent",opponent}};
    std::vector<std::string> history{opening.dump()};
    check(parse(reference.dispatch(history.front())).at("error") == "", "reference start failed");
    check(server.commit_public(history.front()), "public start failed");
    opening["seed"] = 443;
    opening["order"] = "first";
    check(other.commit_public(opening.dump()), "other match start failed");
    const auto isolated = save(other);
    const auto initial = save(server);
    check(initial != isolated, "unrelated games have identical snapshots");
    const auto initialViews = compare(reference, server, 1, true);
    for (int seat : {-1, 2, 3}) {
        bool rejected = false;
        try { (void)server.project_public(seat); }
        catch (const std::invalid_argument&) { rejected = true; }
        check(rejected, "invalid public seat accepted");
    }
    bool oversized = false;
    try { (void)server.commit_public(std::string(2*1024*1024+1, ' ')); }
    catch (const std::length_error&) { oversized = true; }
    check(oversized, "missing public request limit");
    for (auto command : {R"({"op":"project","seat":0})",R"({"op":"save"})",
                         R"({"op":"view"})",R"({"op":"catalog"})",
                         R"({"op":"start","auto":true,"seed":8})",
                         R"({"op":"start","auto":false,"practice":"104010219:C"})",
                         R"({"op":"act","revision":9,"ids":[]})",
                         R"({"op":"act","revision":1,"ids":[1,1]})",
                         R"({"op":"act","revision":1,"ids":[987654]})"}) {
        check(!server.commit_public(command), "invalid public command accepted");
        check(save(server) == initial, "rejection mutated private state");
    }
    auto views = compare(reference, server, 0, true);
    check(views == initialViews, "rejection changed the offered menu");
    // A valid save is still not a public command. It must not replace a
    // room's state or consume the other game's RNG.
    Json resume = Json::parse(isolated);
    resume["op"] = "resume";
    resume.erase("error");
    check(!server.commit_public(resume.dump()) && save(server) == initial,
          "unauthorised state replacement");
    for (int step=0; step<32 && views[0].at("done") != true; ++step) {
        const auto actor = views[0].at("rawActor").get<int>();
        const auto& active = views.at(actor);
        Json ids = active.at("suggested");
        if (step < 2) {
            check(actor == step && active.at("step") == "mulligan", "missing mulligan");
            ids = Json::array({active.at("options").at(0).at("id")});
        }
        const auto cmd = Json{{"op","act"},{"revision",active.at("revision")},{"ids",ids}}.dump();
        check(parse(reference.dispatch(cmd)).at("error") == "", "reference rejected action");
        check(server.commit_public(cmd), "server rejected action");
        history.push_back(cmd);
        views = compare(reference, server, step % 2, step < 4 || step % 7 == 0);
    }

    // Restart replays the committed history without intermediate projections.
    FullSession restored;
    for (const auto& cmd : history) check(restored.commit_public(cmd), "history replay failed");
    check(compare(reference, restored, 1, true) == views && save(restored) == save(server),
          "replay depended on an intermediate projection");
    if (views[0].at("done") != true) {
        const auto end = Json{{"op","act"},{"revision",views[0].at("revision")},
                              {"ids",Json::array({9999})}}.dump();
        check(parse(reference.dispatch(end)).at("done") == true, "reference surrender failed");
        check(restored.commit_public(end), "restored game could not continue");
        // Switch the original session back to the regular API mid-game.
        check(parse(server.dispatch(end)).at("done") == true, "ordinary dispatch stopped working");
        views = compare(reference, restored, 0, true);
        check(views == compare(reference, server, 1, true), "API switch changed the outcome");
    }
    check(views[0].at("done") == true && views[1].at("done") == true, "missing outcome");
    hidden_choice(reference, server, Json::parse(initial));
    check(save(other) == isolated, "another session was changed");
    std::cout << "PASS public action isolation, rejection, seat parity, replay and outcome ("
              << history.size()-1 << " actions)\n";
}
} // namespace

int main() try {
    test();
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
} catch (const overheat::online::Rejected& error) {
    std::cerr << error.code << '\n';
    return 1;
}
