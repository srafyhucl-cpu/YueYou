import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:yueyou/core/config/tts_config.dart';
import 'package:yueyou/core/constants/cyber_error_messages.dart';
import 'package:yueyou/features/audio/domain/tts_audio_buffer.dart';
import 'package:yueyou/features/audio/domain/tts_audio_models.dart';
import 'package:yueyou/features/audio/domain/tts_audio_state.dart';
import 'package:yueyou/features/audio/domain/tts_audio_state_helpers.dart';
import 'package:yueyou/features/audio/domain/tts_engine_interfaces.dart';
import 'package:yueyou/features/audio/providers/tts_fallback_controller.dart';
import 'package:yueyou/features/audio/providers/tts_paused_interrupt_guard.dart';
import 'package:yueyou/features/audio/services/tts_audio_adapters.dart';
import 'package:yueyou/features/audio/services/tts_engine_service.dart';

import '../../utils/test_utils.dart';

class _ThrowingFallbackEngine implements TtsFallbackEngine {
  int speakCalls = 0;

  @override
  Future<void> initialize() async {}

  @override
  Future<void> speak(String text) async {
    speakCalls++;
    throw StateError('local tts unavailable');
  }

  @override
  Future<void> stop() async {}

  @override
  Future<void> dispose() async {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('本地 TTS 平台 speak 异常必须上抛给调用方', () async {
    const channel = MethodChannel('flutter_tts');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'speak') {
        throw PlatformException(code: 'speak_failed');
      }
      return 1;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    final engine = FlutterTtsFallbackEngine();
    await engine.initialize();

    await expectLater(engine.speak('测试'), throwsA(isA<PlatformException>()));
    await engine.dispose();
  });

  test('本地 TTS 失败必须进入错误态并停止降级泵', () async {
    await initializeTestEnvironment();
    final fallback = _ThrowingFallbackEngine();
    final engine = TtsEngineService(
      makeSettings(),
      config: const TtsConfig(
        serverUrl: 'https://test.invalid/tts',
        maxPrefetchQueue: 1,
        requestTimeout: Duration(milliseconds: 50),
        baseRetryDelay: Duration(milliseconds: 1),
      ),
      audioPlayer: FakeAudioPlayer(),
      wakeLock: FakeWakeLock(),
      httpClient: FakeHttpClient(),
      fallbackEngine: fallback,
      delayFn: (duration) =>
          Future<void>.delayed(const Duration(milliseconds: 1)),
    );
    await pumpEventQueue(times: 10);

    TtsAudioItem? currentItem;
    TtsAudioState? state;
    String? fallbackMessage;
    int failureResetCount = 0;

    final controller = TtsFallbackController(
      engine: engine,
      pausedGuard: TtsPausedInterruptGuard(),
      sentenceSourceGetter: () => null,
      sessionGetter: () => 7,
      playbackRateGetter: () => 1.0,
      bufferGetter: () => TtsAudioBuffer(maxSize: 1),
      currentItemGetter: () => currentItem,
      currentItemSetter: (item) => currentItem = item,
      isDisposed: () => false,
      applyState: (next) => state = next,
      snapshotOf: snapshotOf,
      onConsecutiveFailuresReset: (_) => failureResetCount++,
      fallbackMessageSetter: (message) => fallbackMessage = message,
    );

    await controller.degradeToLocal(
      TtsAudioRequest(lineIndex: 3, text: '这是一句用于验证本地降级失败的测试文本', title: '测试章节'),
    );

    expect(fallback.speakCalls, 1);
    expect(currentItem, isNull);
    expect(controller.isDegradedToLocal, isFalse);
    expect(failureResetCount, 1);
    expect(fallbackMessage, isNull);
    expect(state, isA<TtsAudioError>());
    final error = state! as TtsAudioError;
    expect(error.type, TtsAudioErrorType.playback);
    expect(error.message, CyberErrorMessages.ttsLocalPlaybackFailed);
    expect(error.recoverable, isTrue);
    expect(error.session, 7);

    engine.dispose();
  });
}
