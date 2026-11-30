import 'package:file_picker/file_picker.dart';
import 'package:yueyou/features/library/domain/txt_file_picker.dart';

/// 基于 file_picker 的生产环境 TXT 文件选择器。
class FilePickerTxtFilePicker implements TxtFilePicker {
  const FilePickerTxtFilePicker();

  @override
  Future<PickedTxtFile?> pickTxtFile() async {
    final FilePickerResult? result = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['txt'],
      allowMultiple: false,
      withData: false,
      lockParentWindow: true,
    );

    if (result == null || result.files.isEmpty) {
      return null;
    }

    final PlatformFile file = result.files.single;
    return PickedTxtFile(name: file.name, path: file.path);
  }
}
