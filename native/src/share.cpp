#include <overheat/share.hpp>
#include "printings.hpp"
#include <algorithm>
#include <array>
#include <cstdint>
#include <stdexcept>

namespace overheat {
namespace {
using core::Printing;
using std::string_view;
constexpr string_view alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
constexpr int total=50, minimum=13, copies=4;
void require(bool ok) {
    if(!ok) throw std::invalid_argument("Invalid deck share code or card list");
}

// C(657,50) and the intermediate products for the recurrence fit in 288
// bits. Use unsigned 32-bit limbs so the same code works on MSVC and NDK.
struct Rank {
    std::array<std::uint32_t,9> w{};
    Rank(std::uint64_t value=0) {
        w[0]=static_cast<std::uint32_t>(value);
        w[1]=static_cast<std::uint32_t>(value>>32);
    }
    bool operator<(const Rank& r) const {
        return std::lexicographical_compare(w.rbegin(),w.rend(),r.w.rbegin(),r.w.rend());
    }
    void add(const Rank& r) {
        std::uint64_t carry=0;
        for(std::size_t i=0;i<w.size();++i) {
            carry+=static_cast<std::uint64_t>(w[i])+r.w[i];
            w[i]=static_cast<std::uint32_t>(carry);
            carry>>=32;
        }
        require(!carry);
    }
    void sub(const Rank& r) {
        std::uint64_t borrow=0;
        for(std::size_t i=0;i<w.size();++i) {
            const auto diff=static_cast<std::uint64_t>(w[i])-r.w[i]-borrow;
            w[i]=static_cast<std::uint32_t>(diff);
            borrow=diff>>63;
        }
        require(!borrow);
    }
    void scale(unsigned m,unsigned d) {
        std::uint64_t carry=0;
        for(auto& word:w) {
            carry+=static_cast<std::uint64_t>(word)*m;
            word=static_cast<std::uint32_t>(carry);
            carry>>=32;
        }
        require(!carry && d);
        for(auto it=w.rbegin();it!=w.rend();++it) {
            carry=(carry<<32)|*it;
            *it=static_cast<std::uint32_t>(carry/d);
            carry%=d;
        }
        require(!carry);
    }
    int bit(int i) const { return (w[i/32]>>(i%32))&1; }
};

Rank choose(int n,int k) {
    if(n<k) return {};
    Rank value=1;
    k=std::min(k,n-k);
    for(int i=1;i<=k;++i) value.scale(n-k+i,i);
    return value;
}
int width(Rank range) {
    range.sub(1);
    int n=static_cast<int>(range.w.size())*32;
    while(n && !range.bit(n-1)) --n;
    return n;
}

// At most C(49,24) positive compositions of fifty. Only store reachable
// entries, so a 64-bit count is sufficient even without the four-copy cap.
std::uint64_t ways(int extra,int slots) {
    static const auto counts=[] {
        std::array<std::array<std::uint64_t,total+1>,total+1> table{};
        table[0][0]=1;
        for(int n=1;n<=total;++n)
            for(int e=0;e<=total-n;++e)
                for(int v=0;v<copies && v<=e;++v) table[n][e]+=table[n-1][e-v];
        return table;
    }();
    return extra<0?0:counts[slots][extra];
}

enum class OhrRelease { Before, First, Current };

struct Index {
    std::vector<const Printing*> entries;
    std::map<string_view,int> ids;
    std::uint32_t signature=0x811c9dc5u;
    explicit Index(bool originals, OhrRelease release = OhrRelease::Current) {
        for(const auto& c:core::printings) {
            if(originals && c.adjusted) continue;
            // An adjusted OHR shares the ownership key of its original printing.
            const string_view key=c.ownership;
            if(key.find(":OHR")!=string_view::npos) {
                if(release==OhrRelease::Before) continue;
                if(release==OhrRelease::First && key!="101100096:OHR" &&
                   key!="102050090:OHR" && key!="105110115:OHR") continue;
            }
            require(ids.emplace(c.ref,static_cast<int>(entries.size())).second);
            entries.push_back(&c);
        }
        auto hash=[&](string_view s) {for(unsigned char ch:s) signature=(signature^ch)*0x01000193u;};
        hash(std::to_string(entries.size())+"|");
        for(const auto* c:entries) {
            if(c!=entries.front()) hash("\x1f");
            hash(c->ref);
        }
    }
    const Printing* lookup(string_view ref) const {
        const auto it=ids.find(ref);
        return it==ids.end()?nullptr:entries[it->second];
    }
};
const Index& index_for(Catalog catalog=Catalog::Current) {
    static_assert(std::size(core::printings)==657,"Review catalog signature, ordering and integer bounds");
    static const Index current(false),legacy(true,OhrRelease::Before),first(false,OhrRelease::First);
    if(catalog==Catalog::FirstOhr) return first;
    return catalog==Catalog::Current?current:legacy;
}

// Resolve the signed directory before interpreting any combination rank.
const Index& decode_index(int size,std::uint32_t signature) {
    static const Index originals(true), first_originals(true,OhrRelease::First),
        before(false,OhrRelease::Before);
    for(const auto* index:{&index_for(),&originals,&index_for(Catalog::FirstOhr),&first_originals,&before,&index_for(Catalog::Original)}) {
        if(size==static_cast<int>(index->entries.size()) && signature==index->signature) return *index;
    }
    throw std::invalid_argument("Unknown deck share catalog");
}

struct Bits {
    std::string data;
    std::size_t pos=0;
    void write(const Rank& value,int size) {
        while(size) data.push_back(static_cast<char>('0'+value.bit(--size)));
    }
    Rank read(int size) {
        require(pos+size<=data.size());
        Rank r;
        for(int i=size-1;i>=0;--i)
            r.w[i/32]|=static_cast<std::uint32_t>(data[pos++]-'0')<<(i%32);
        return r;
    }
    std::string encode() {
        while(data.size()%8) data+='0';
        while(data.size()%6) data+='0';
        std::string out;
        while(pos<data.size()) out+=alphabet[read(6).w[0]];
        require(out.size()<=64);
        return out;
    }
    explicit Bits(string_view code) {
        const auto first=code.find_first_not_of(" \n\r\t\v\f");
        require(first!=string_view::npos);
        code=code.substr(first,code.find_last_not_of(" \n\r\t\v\f")-first+1);
        require(code.size()<=64 && code.size()%4!=1);
        for(char c:code) {
            const auto n=alphabet.find(c);
            require(n!=string_view::npos);
            write(n,6);
        }
        data.resize(data.size()/8*8);
    }
    Bits()=default;
};
} // namespace

std::string encode_deck(const DeckRefs& cards,Catalog catalog) {
    require(cards.size()==total);
    const auto& index=index_for(catalog);
    std::map<int,int> counts;
    for(const auto& card:cards) {
        const auto it=index.ids.find(card);
        require(it!=index.ids.end());
        require(++counts[it->second]<=copies);
    }
    const int size=static_cast<int>(index.entries.size()), k=static_cast<int>(counts.size());
    Rank selections;
    std::uint64_t composition=0;
    int i=0,extra=total-k;
    for(auto [id,n]:counts) {
        selections.add(choose(id,++i));
        for(int v=0;v<n-1;++v) composition+=ways(extra-v,k-i);
        extra-=n-1;
    }
    Bits out;
    out.write(1,4);
    out.write(size,10);
    out.write(index.signature,32);
    out.write(k-minimum,6);
    out.write(selections,width(choose(size,k)));
    out.write(composition,width(ways(total-k,k)));
    return out.encode();
}

DeckRefs decode_deck(string_view code) {
    Bits in(code);
    require(in.read(4).w[0]==1);
    const int size=static_cast<int>(in.read(10).w[0]);
    const auto& index=decode_index(size,in.read(32).w[0]);
    const int k=static_cast<int>(in.read(6).w[0])+minimum;
    require(k<=total);
    const auto sets=choose(size,k);
    const Rank compositions=ways(total-k,k);
    auto set_rank=in.read(width(sets)), count_rank=in.read(width(compositions));
    require(set_rank<sets && count_rank<compositions && in.data.find('1',in.pos)==std::string::npos);

    std::array<int,total> ids{};
    // Descend Pascal's triangle without a second big-integer allocation per entry.
    int n=size-1;
    auto bound=choose(n,k);
    for(int i=k;i>0;--i) {
        while(set_rank<bound) {
            bound.scale(n-i,n);
            --n;
        }
        ids[i-1]=n;
        set_rank.sub(bound);
        if(i>1) bound.scale(i,n);
        --n;
    }
    int extra=total-k;
    DeckRefs out;
    for(int i=0;i<k;++i) {
        int v=0;
        for(;v<copies;++v) {
            const Rank count=ways(extra-v,k-i-1);
            if(count_rank<count) break;
            count_rank.sub(count);
        }
        require(v<copies);
        extra-=v;
        out.insert(out.end(),v+1,index.entries[ids[i]]->ref);
    }
    require(out.size()==total);
    return out;
}

DeckIssue validate_deck(const DeckRefs& cards) {
    if(cards.size()!=total) return DeckIssue::Size;
    int marks=0;
    std::vector<const Printing*> faces;
    for(const auto& ref:cards) {
        auto* p=index_for().lookup(ref);
        if(!p) return DeckIssue::Unknown;
        faces.push_back(p);
        marks+=p->god;
    }
    if(marks>10) return DeckIssue::GodMarkLimit;
    std::map<string_view,std::pair<bool,int>> groups;
    for(const auto* p:faces) {
        const string_view ref=p->ref;
        auto& [version,count]=groups[ref.substr(0,ref.find(':'))];
        if(count && version!=p->adjusted) return DeckIssue::MixedVersions;
        version=p->adjusted;
        if(++count>copies) return DeckIssue::GroupLimit;
    }
    return DeckIssue::None;
}

std::vector<std::size_t> missing_slots(const DeckRefs& cards,const std::map<std::string,unsigned>& owned) {
    std::vector<std::size_t> result;
    std::map<string_view,unsigned> used;
    for(std::size_t i=0;i<cards.size();++i) {
        const auto* p=index_for().lookup(cards[i]);
        require(p!=nullptr);
        const auto it=owned.find(p->ownership);
        if(++used[p->ownership]>(it==owned.end()?0:it->second)) result.push_back(i);
    }
    return result;
}
} // namespace overheat
