import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:yueyou/features/dashboard/presentation/dashboard_screen.dart';
import 'package:yueyou/main.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('首次启动未同意时只渲染 ConsentApp，不初始化完整业务栈', () async {
    var fullInitCount = 0;
    var sentryInitCount = 0;
    Widget? launched;

    final startup = YueYouStartup(
      hasAgreedPrivacy: () => false,
      getAgreedPrivacyVersion: () => null,
      setHasAgreedPrivacy: (_) async {},
      setAgreedPrivacyVersion: (_) async {},
      privacyPolicyVersion: 'v1',
      initializeFullInfrastructure: () async => fullInitCount++,
      initializeSentry: (runner) async {
        sentryInitCount++;
        await runner();
      },
      runWidget: (widget) => launched = widget,
      exitApp: () async {},
    );

    late Future<void> launchFuture;
    HttpOverrides.runZoned<void>(
      () => launchFuture = startup.launch(),
      createHttpClient: (_) {
        throw StateError('隐私同意前禁止创建 HTTP 客户端');
      },
    );
    await launchFuture;

    expect(fullInitCount, 0);
    expect(sentryInitCount, 0);
    expect(launched, isA<ConsentApp>());
  });

  testWidgets('ConsentApp 同意前不创建 ProviderScope 或 Dashboard', (tester) async {
    await tester.pumpWidget(
      ConsentApp(onAgreed: () async {}, onDeclined: () async {}),
    );

    expect(find.byType(ProviderScope), findsNothing);
    expect(find.byType(DashboardScreen), findsNothing);
    expect(find.text('同意'), findsOneWidget);
    expect(find.text('不同意并退出'), findsOneWidget);
  });

  testWidgets('ConsentApp 点击同意后才持久化授权并启动完整业务栈', (tester) async {
    var agreed = false;
    String? agreedVersion;
    var fullInitCount = 0;
    var sentryInitCount = 0;
    Widget? launched;

    final startup = YueYouStartup(
      hasAgreedPrivacy: () => false,
      getAgreedPrivacyVersion: () => null,
      setHasAgreedPrivacy: (value) async => agreed = value,
      setAgreedPrivacyVersion: (value) async => agreedVersion = value,
      privacyPolicyVersion: 'v1',
      initializeFullInfrastructure: () async => fullInitCount++,
      initializeSentry: (runner) async {
        sentryInitCount++;
        await runner();
      },
      runWidget: (widget) => launched = widget,
      exitApp: () async {},
    );

    await startup.launch();
    await tester.pumpWidget(launched!);
    await tester.tap(find.text('同意'));
    await tester.pump();

    expect(agreed, isTrue);
    expect(agreedVersion, 'v1');
    expect(fullInitCount, 1);
    expect(sentryInitCount, 1);
    expect(launched, isA<ProviderScope>());
  });

  test('已同意启动时直接初始化完整业务栈', () async {
    var fullInitCount = 0;
    var sentryInitCount = 0;
    Widget? launched;

    final startup = YueYouStartup(
      hasAgreedPrivacy: () => true,
      getAgreedPrivacyVersion: () => 'v1',
      setHasAgreedPrivacy: (_) async {},
      setAgreedPrivacyVersion: (_) async {},
      privacyPolicyVersion: 'v1',
      initializeFullInfrastructure: () async => fullInitCount++,
      initializeSentry: (runner) async {
        sentryInitCount++;
        await runner();
      },
      runWidget: (widget) => launched = widget,
      exitApp: () async {},
    );

    await startup.launch();

    expect(fullInitCount, 1);
    expect(sentryInitCount, 1);
    expect(launched, isA<ProviderScope>());
  });

  test('协议版本升级后重新进入同意页，不初始化完整业务栈', () async {
    var fullInitCount = 0;
    Widget? launched;

    final startup = YueYouStartup(
      hasAgreedPrivacy: () => true,
      getAgreedPrivacyVersion: () => 'v1',
      setHasAgreedPrivacy: (_) async {},
      setAgreedPrivacyVersion: (_) async {},
      privacyPolicyVersion: 'v2',
      initializeFullInfrastructure: () async => fullInitCount++,
      initializeSentry: (runner) async => runner(),
      runWidget: (widget) => launched = widget,
      exitApp: () async {},
    );

    await startup.launch();

    expect(fullInitCount, 0);
    expect(launched, isA<ConsentApp>());
  });

  testWidgets('ConsentApp 点击拒绝时只执行退出回调', (tester) async {
    var declined = false;
    var agreed = false;

    await tester.pumpWidget(
      ConsentApp(
        onAgreed: () async => agreed = true,
        onDeclined: () async => declined = true,
      ),
    );

    await tester.tap(find.text('不同意并退出'));
    await tester.pump();

    expect(declined, isTrue);
    expect(agreed, isFalse);
  });
}
