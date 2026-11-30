/// 用户选中的 TXT 文件描述。
///
/// 只暴露导入流程需要的路径与文件名，避免领域层依赖 file_picker 的具体实现。
class PickedTxtFile {
  const PickedTxtFile({required this.name, this.path});

  /// 文件名，用于导入标题与日志。
  final String name;

  /// 本地文件路径；部分平台（例如 Web）可能为空。
  final String? path;
}

/// TXT 文件选择器抽象。
///
/// 生产实现包装系统文件选择器，测试实现返回受控结果，避免直接替换插件单例。
abstract interface class TxtFilePicker {
  Future<PickedTxtFile?> pickTxtFile();
}
