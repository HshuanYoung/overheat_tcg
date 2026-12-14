#include <overheat/share.hpp>
#include <algorithm>
#include <iostream>
#include <sstream>
#include <stdexcept>
using namespace overheat;

namespace {
const char* label(DeckIssue issue) {
    switch(issue) {
    case DeckIssue::None: return "valid";
    case DeckIssue::MixedVersions: return "mixedVersions";
    case DeckIssue::GroupLimit: return "groupLimit";
    case DeckIssue::GodMarkLimit: return "godMarkLimit";
    default: throw std::logic_error("unexpected validation result");
    }
}
void check(bool ok) {
    if(!ok) throw std::runtime_error("share code mismatch");
}
void self_test() {
    const std::string code="GihIjIjYGTovnjmfgpP_JeoLo_uA";
    const auto refs=decode_deck("  "+code+"\n");
    check(refs.size()==50 && validate_deck(refs)==DeckIssue::None);
    check(decode_deck("GjiSWQfUGhESoBUY3VYqRsN24_uA")==refs);
    check(encode_deck(refs)=="GkUtELWcGr3_unYnq9xGhudCw_uA" && encode_deck(refs,Catalog::Original)=="GiZGyewEGQcg3eqzJgjK_c9vY_uA");
    check(decode_deck(encode_deck(refs))==refs);
    check(decode_deck(encode_deck(refs,Catalog::Original))==refs);
    const std::string adjusted_code="GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw";
    const auto adjusted_refs=decode_deck(adjusted_code);
    check(decode_deck("GjiSWQfUNSxN0QZ7Cirhn3Ugj0B9OoY")==adjusted_refs);
    check(encode_deck(adjusted_refs)=="GkUtELWcNZWswlhIhpoQJ-MnZqR9OoY");
    check(decode_deck(encode_deck(adjusted_refs))==adjusted_refs);
    try { encode_deck(adjusted_refs,Catalog::Original); check(false); } catch(const std::invalid_argument&) {}
    check(validate_deck({})==DeckIssue::Size);
    check(validate_deck(DeckRefs(50,"unknown"))==DeckIssue::Unknown);
    for(const auto& wrong:{std::string(),code+"!",code.substr(0,18),std::string(65,'A'),"A"+code.substr(1)}) {
        try { decode_deck(wrong); check(false); } catch(const std::invalid_argument&) {}
    }
    const std::string original="102050090:SR", adjusted=original+":adjusted";
    const std::string rare="104020066:R", promo="104020066:PR";
    check(missing_slots({adjusted,adjusted},{{original,2}}).empty());
    const std::string ohr="102050090:OHR", ohr_adjusted=ohr+":adjusted";
    auto with_ohr=adjusted_refs;
    std::replace(with_ohr.begin(),with_ohr.end(),adjusted,ohr_adjusted);
    check(decode_deck("GjiSWQfUNSxN0QZ7Cirhn3Ugjzh9OoY")==with_ohr);
    std::replace(with_ohr.begin(),with_ohr.end(),ohr_adjusted,ohr);
    check(decode_deck("GjORrpD8NOomgLJ0jseQ9AmrSHx9OoY")==with_ohr);
    check(decode_deck("Gj41J5lcNU6XKcJPe4N8AbriJRR9OoY")==with_ohr);
    check(missing_slots({adjusted,ohr_adjusted,ohr_adjusted},{{original,4},{ohr,1}})==std::vector<std::size_t>{2});
    check(missing_slots({original,adjusted},{{original,1}})==std::vector<std::size_t>{1});
    check(missing_slots({rare,rare,promo,promo},{{rare,2},{promo,2}}).empty());
    check(missing_slots({promo,rare,promo,rare},{{rare,4},{promo,1}})==std::vector<std::size_t>{2});
    std::cout<<"PASS Web v1, current and legacy catalogs, malformed inputs and four inventory cases\n";
}
std::string reply(const std::string& line) {
    std::istringstream in(line);
    std::string op;
    in>>op;
    if(op=="encode" || op=="legacy") {
        DeckRefs refs;
        for(std::string ref;in>>ref;) refs.push_back(ref);
        return "OK "+encode_deck(refs,op=="encode"?Catalog::Current:Catalog::Original);
    }
    const auto cards=decode_deck(line);
    std::string out=std::string("OK ")+label(validate_deck(cards));
    for(const auto& ref:cards) out+=" "+ref;
    return out;
}
}

int main(int argc,char** argv) {
    if(argc==2 && std::string(argv[1])=="--self-test") {
        self_test();
        return 0;
    }
    for(std::string line;std::getline(std::cin,line);) {
        try { std::cout<<reply(line)<<'\n'; }
        catch(const std::invalid_argument&) { std::cout<<"ERR\n"; }
    }
}
