import 'package:flutter_test/flutter_test.dart';
import 'package:yueyou/core/config/app_info_config.dart';

void main() {
  test('默认市场链接使用 Android 实际包名', () {
    expect(
      AppInfoConfig.marketDownloadUrl,
      'https://play.google.com/store/apps/details?id=cn.hclstudio.yueyou',
    );
  });
}
