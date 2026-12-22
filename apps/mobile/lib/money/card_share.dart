import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Sharing card details (spec 0034 §4, ADR-0025): a copy of packages/money/src/card-share.ts. Name, number and valid
/// till are on at first; CVV and the back photo are off and warn; the PIN is never offered. Built on the phone after
/// unlocking; nothing here reaches the server.
const shareParts = ['name', 'number', 'expiry', 'front', 'cvv', 'back'];
const shareDefault = {'name': true, 'number': true, 'expiry': true, 'front': true, 'cvv': false, 'back': false};
const shareRisky = ['cvv', 'back'];
const shareLabel = {
  'name': 'Name on card',
  'number': 'Card number',
  'expiry': 'Valid till',
  'front': 'Front photo',
  'cvv': 'CVV',
  'back': 'Back photo',
};

class ShareCard {
  const ShareCard({required this.title, this.network, this.holder, this.number, this.expiry, this.cvv});
  final String title;
  final String? network;
  final String? holder;
  final String? number;
  final String? expiry;
  final String? cvv;
}

const _network = {'visa': 'Visa', 'mastercard': 'Mastercard', 'rupay': 'RuPay', 'amex': 'Amex', 'diners': 'Diners'};

/// "4111 1111 1111 1111"; an Amex as 4-6-5.
String groupNumber(String n) {
  final d = n.replaceAll(RegExp(r'\D'), '');
  if (d.length == 15) return '${d.substring(0, 4)} ${d.substring(4, 10)} ${d.substring(10)}';
  return d.replaceAllMapped(RegExp(r'(.{4})(?=.)'), (m) => '${m[1]} ');
}

/// The message: each card's title, then only the chosen lines. The PIN is never in it.
String cardMessage(List<ShareCard> cards, Map<String, bool> pick) => cards
    .map((c) {
      final net = _network[c.network];
      final lines = [net != null ? '${c.title} · $net' : c.title];
      bool has(String? v) => v != null && v.isNotEmpty;
      if (pick['name'] == true && has(c.holder)) lines.add('Name: ${c.holder}');
      if (pick['number'] == true && has(c.number)) lines.add('Number: ${groupNumber(c.number!)}');
      if (pick['expiry'] == true && has(c.expiry)) lines.add('Valid till: ${c.expiry}');
      if (pick['cvv'] == true && has(c.cvv)) lines.add('CVV: ${c.cvv}');
      return lines.join('\n');
    })
    .join('\n\n');

typedef SharePhoto = ({String name, Uint8List bytes});

/// What only Android can do here (CardShare.kt): no screenshots while details show, WhatsApp, the share sheet.
abstract interface class CardNative {
  Future<void> secure(bool on);
  Future<bool> hasWhatsApp();

  /// False when it couldn't be handed over (WhatsApp gone, say).
  Future<bool> share({required String text, List<SharePhoto> photos = const [], bool whatsapp = false});
}

class ChannelCardNative implements CardNative {
  static const _ch = MethodChannel('orvyn/cards');
  @override
  Future<void> secure(bool on) async {
    try {
      await _ch.invokeMethod<void>('secure', on);
    } on MissingPluginException {
      // not on Android
    }
  }

  @override
  Future<bool> hasWhatsApp() async {
    try {
      return await _ch.invokeMethod<bool>('whatsapp') ?? false;
    } on MissingPluginException {
      return false;
    }
  }

  @override
  Future<bool> share({required String text, List<SharePhoto> photos = const [], bool whatsapp = false}) async {
    try {
      return await _ch.invokeMethod<bool>('share', {
            'text': text,
            'whatsapp': whatsapp,
            'photos': [
              for (final p in photos) {'name': p.name, 'bytes': p.bytes},
            ],
          }) ??
          false;
    } on MissingPluginException {
      return false;
    }
  }
}

final cardNativeProvider = Provider<CardNative>((_) => ChannelCardNative());
