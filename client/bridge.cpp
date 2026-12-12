#include <overheat/session.hpp>
#include <godot_cpp/classes/ref_counted.hpp>
#include <godot_cpp/core/class_db.hpp>
#include <godot_cpp/godot.hpp>
#include <godot_cpp/variant/packed_int64_array.hpp>
#include <cstdint>
#include <string>
#include <vector>

namespace {
using namespace godot;

// One engine session per Godot instance. Only UTF-8 snapshots and instance IDs
// cross this boundary; card rules, costs and legality stay in the shared core.
class OverheatSession final : public RefCounted {
    GDCLASS(OverheatSession, RefCounted)
    overheat::Session session;

    static String text(const std::string &value) {
        return String::utf8(value.data(), static_cast<int64_t>(value.size()));
    }

protected:
    static void _bind_methods() {
        ClassDB::bind_method(D_METHOD("start", "scenario", "seed"), &OverheatSession::start);
        ClassDB::bind_method(D_METHOD("apply", "revision", "ids"), &OverheatSession::apply);
        ClassDB::bind_method(D_METHOD("view"), &OverheatSession::view);
        ClassDB::bind_method(D_METHOD("catalog", "scenario"), &OverheatSession::catalog);
        ClassDB::bind_method(D_METHOD("share_code", "scenario"), &OverheatSession::share_code);
        ClassDB::bind_method(D_METHOD("save"), &OverheatSession::save);
        ClassDB::bind_method(D_METHOD("restore", "snapshot"), &OverheatSession::restore);
    }

public:
    String start(const String &scenario, int64_t seed) {
        return text(session.start(scenario.utf8().get_data(), static_cast<uint32_t>(seed)));
    }
    String apply(int64_t revision, const PackedInt64Array &ids) {
        std::vector<uint32_t> choices;
        choices.reserve(ids.size());
        for (int64_t i = 0; i < ids.size(); ++i) {
            choices.push_back(static_cast<uint32_t>(ids[i]));
        }
        return text(session.apply(static_cast<uint32_t>(revision), choices));
    }
    String view() const { return text(session.view()); }
    String catalog(const String &scenario) const { return text(session.catalog(scenario.utf8().get_data())); }
    String share_code(const String &scenario) const { return text(session.share_code(scenario.utf8().get_data())); }
    String save() const { return text(session.save()); }
    bool restore(const String &snapshot) {
        const CharString bytes = snapshot.utf8();
        return session.restore(std::string(bytes.get_data(), bytes.length()));
    }
};

void initialize(ModuleInitializationLevel level) {
    if (level == MODULE_INITIALIZATION_LEVEL_SCENE) {
        GDREGISTER_CLASS(OverheatSession);
    }
}

void terminate(ModuleInitializationLevel) {}
} // namespace

extern "C" GDExtensionBool GDE_EXPORT overheat_init(
    GDExtensionInterfaceGetProcAddress get_proc, GDExtensionClassLibraryPtr library,
    GDExtensionInitialization *initialization) {
    godot::GDExtensionBinding::InitObject entry(get_proc, library, initialization);
    entry.register_initializer(initialize);
    entry.register_terminator(terminate);
    entry.set_minimum_library_initialization_level(godot::MODULE_INITIALIZATION_LEVEL_SCENE);
    return entry.init();
}
