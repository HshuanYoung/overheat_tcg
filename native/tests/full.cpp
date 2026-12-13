#include <overheat/full.hpp>
#include <iostream>
#include <stdexcept>

namespace {
void require(bool ok,const char* message) {
    if(!ok) throw std::runtime_error(message);
}
void self_test(overheat::FullSession& duel) {
    using namespace std::literals;
    constexpr auto start=R"({"op":"start","first":true,"seed":22})"sv;
    constexpr auto view=R"({"op":"view"})"sv;
    constexpr auto save=R"({"op":"save"})"sv;
    const auto v=duel.dispatch(start);
    require(v.find(R"("step":"mulligan")")!=std::string::npos,"opening");
    const auto checkpoint=duel.dispatch(save);
    require(checkpoint.find("packVersion")!=std::string::npos,"unversioned save");
    for(auto invalid : {R"({"op":"act","revision":9,"ids":[]})",
                        R"({"op":"act","revision":1,"ids":[1,1]})",
                        R"({"op":"start","seed":99,"deck":[]})",
                        R"({"op":"resume","save":{"packVersion":"stale"}})"}) {
        const auto rejection=duel.dispatch(invalid);
        require(rejection.find(R"("error":")")!=std::string::npos &&
                rejection.find(R"("error":"")")==std::string::npos,"invalid command accepted");
        require(duel.dispatch(view)==v && duel.dispatch(save)==checkpoint,"command mutated state or random stream");
    }
    overheat::FullSession other;
    require(other.dispatch(start)==v,"nondeterministic opening");
    auto first=duel.dispatch(R"({"op":"act","revision":1,"ids":[]})");
    require(first.find(R"("step":"main")")!=std::string::npos,"first main");
    require(other.dispatch(view)==v,"shared session state");
    require(duel.dispatch(std::string(R"({"op":"resume",)")+checkpoint.substr(1))==v,"resume");
    for(const auto& bad : {std::string("[[]"),std::string(110,'['),std::string(2097153,' ')}) {
        bool rejected=false;
        try { duel.dispatch(bad); } catch(const std::exception&) { rejected=true; }
        require(rejected && duel.dispatch(view)==v,"malformed message affected state");
    }
    std::cout<<"PASS full session isolation, replay, rejection and rollback\n";
}
}

int main(int argc,char** argv) try {
    overheat::FullSession duel;
#if defined(OVERHEAT_SERVER_CACHE) && defined(OVERHEAT_PROBE)
    // Activate the production server bindings before running probe vectors.
    require(duel.commit_public(R"({"op":"start","auto":false,"order":"first","seed":1})"),
            "public fixture initialization failed");
#endif
    if(argc==2 && std::string_view(argv[1])=="--self-test") {self_test(duel);return 0;}
    std::string line;
    while(std::getline(std::cin,line)) {
        try {
            std::cout << duel.dispatch(line) << std::endl;
        } catch(const std::exception& e) {
            std::cout << "{\"luaError\":\"";
            for(const unsigned char c:std::string(e.what())) {
                if(c=='"'||c=='\\') std::cout << '\\';
                std::cout << (c<32?' ':static_cast<char>(c));
            }
            std::cout << "\"}" << std::endl;
        }
    }
} catch(const std::exception& e) {
    std::cerr << e.what() << '\n';
    return 1;
}
