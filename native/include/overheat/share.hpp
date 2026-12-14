#pragma once
#include <cstddef>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace overheat {
using DeckRefs = std::vector<std::string>;
enum class Catalog { Current, Original, FirstOhr };
enum class DeckIssue { None, Size, Unknown, GodMarkLimit, MixedVersions, GroupLimit };

// The codec preserves exact printings, including adjusted versions. Importing
// a structurally valid code does not imply battle legality or card ownership.
std::string encode_deck(const DeckRefs& cards,Catalog catalog=Catalog::Current);
DeckRefs decode_deck(std::string_view code);
DeckIssue validate_deck(const DeckRefs& cards);
std::vector<std::size_t> missing_slots(const DeckRefs& cards,const std::map<std::string,unsigned>& owned);
} // namespace overheat
