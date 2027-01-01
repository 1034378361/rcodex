import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../side_chat/transport.dart';
import 'palette.dart';

class StylePacks extends ChangeNotifier {
  MobileTransport? _net;
  String _key = '';
  int _revision = 0;
  bool saving = false;
  List<Data> packs = officialPacks;
  Data active = officialPacks.first;
  String get name => active['name'];
  bool get customTheme => active['id'] != 'default';
  ThemeData apply(ThemeData base) => applyPack(base, active);
  void unbind(String id) {
    if (_key == 'style-packs.v2.$id') {
      bind('', null);
    }
  }

  Future<void> bind(String id, MobileTransport? net) async {
    final rev = ++_revision;
    _net = net;
    _key = 'style-packs.v2.$id';
    saving = false;
    packs = officialPacks;
    active = packs.first;
    await Future<void>.delayed(Duration.zero);
    if (rev != _revision) return;
    notifyListeners();
    if (net == null) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      if (rev != _revision) return;
      final cached = prefs.getString(_key);
      if (cached != null) _restore(jsonDecode(cached) as Data);
    } catch (_) {
      /* 缓存损坏时仍请求服务端 */
    }
    if (rev == _revision) await refresh();
  }

  void _restore(Data data) {
    if (data['customPacks'] is! List || data['activePackId'] is! String) {
      throw const FormatException();
    }
    final ids = officialPacks.map((e) => e['id']).toSet();
    packs = [
      ...officialPacks,
      for (final p in rows(data['customPacks']).take(16))
        if (p['id'] is String &&
            p['name'] is String &&
            p['tokens'] is Data &&
            [1, 2].contains(p['schemaVersion']) &&
            ids.add(p['id']))
          p,
    ];
    active = packs.firstWhere(
      (p) => p['id'] == data['activePackId'],
      orElse: () => packs.first,
    );
    notifyListeners();
  }

  Future<void> _cache() async {
    final key = _key;
    final value = jsonEncode({
      'activePackId': active['id'],
      'customPacks': packs.skip(officialPacks.length).toList(),
    });
    try {
      await (await SharedPreferences.getInstance()).setString(key, value);
    } catch (_) {
      /* 缓存失败不撤销已确认的远端写入 */
    }
  }

  Future<void> refresh() async {
    if (saving || _net == null) return;
    final rev = ++_revision;
    try {
      final res = await _net!.json('/ui-style-packs');
      if (rev != _revision || res['ok'] != true) return;
      _restore(res);
      await _cache();
    } catch (_) {
      /* 弱网保留当前空间快照 */
    }
  }

  Future<bool> select(Data pack) async {
    if (saving || !packs.contains(pack) || _net == null) return false;
    if (active == pack) return true;
    final prev = active, rev = ++_revision;
    active = pack;
    saving = true;
    notifyListeners();
    try {
      final res = await _net!.json(
        '/ui-style-packs/active',
        method: 'PUT',
        body: {'packId': pack['id']},
      );
      if (rev != _revision) return false;
      if (res['ok'] != true || res['activePackId'] != pack['id']) {
        throw const FormatException();
      }
      await _cache();
      return true;
    } catch (_) {
      if (rev == _revision) active = prev;
      return false;
    } finally {
      if (rev == _revision) {
        saving = false;
        notifyListeners();
      }
    }
  }
}
