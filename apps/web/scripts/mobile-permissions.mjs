import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Both location keys are required by the installed iOS plugin. The app
// requests foreground access only and never enables a background mode.
export function usageDescriptions() {
  const location = [
    'Suggest a service address or pin your work area. If you share your trip, the booked customer sees your location while the booking is open on screen.',
    'نقترح عنوان الخدمة أو نحدّد منطقة عملك. إذا اخترت مشاركة رحلتك، يرى عميل الحجز موقعك أثناء عرض شاشة الحجز.',
  ];
  return {
    NSCameraUsageDescription: [
      'Take a photo for a service request, profile or chat, or photograph an identity document or receipt for review.',
      'التقط صورة لطلب الخدمة أو الملف الشخصي أو المحادثة، أو صوّر مستند الهوية أو الإيصال للمراجعة.',
    ],
    NSPhotoLibraryUsageDescription: [
      'Choose a photo for your service request, profile, verification, portfolio, receipt or chat.',
      'اختر صورة لطلب الخدمة أو الملف الشخصي أو التحقق أو معرض الأعمال أو الإيصال أو المحادثة.',
    ],
    // Required plugin declaration. The capture adapter uses saveToGallery: false.
    NSPhotoLibraryAddUsageDescription: [
      'Photos taken for attachments are not automatically saved to your library.',
      'لا تُحفظ صور المرفقات الملتقطة تلقائيًا في مكتبتك.',
    ],
    NSLocationWhenInUseUsageDescription: location,
    NSLocationAlwaysAndWhenInUseUsageDescription: location,
    NSMicrophoneUsageDescription: [
      'Use your microphone to speak with the other participant in an in-app service call.',
      'استخدم الميكروفون للتحدث مع الطرف الآخر في مكالمة الخدمة داخل التطبيق.',
    ],
  };
}

// A standard Xcode variant group makes the OS prompt follow the device
// language, including before the web view has read the in-app preference.
export function configureIOSPrompts(root, insert) {
  const entries = Object.entries(usageDescriptions());
  const declarations = entries.map(
    ([key, [en]]) =>
      '    <key>' +
      key +
      '</key><string>' +
      en.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
      '</string>',
  );
  insert(
    'App/App/Info.plist',
    /<\/dict>\s*<\/plist>/g,
    declarations.join('\n') + '\n</dict></plist>',
  );

  const project = 'App/App.xcodeproj/project.pbxproj';
  const group = 'A0A0B1C2D3E4F50612345670';
  const resource = 'A0A0B1C2D3E4F50612345671';
  const references = [];
  const children = [];
  for (const [index, lang] of ['en', 'ar'].entries()) {
    const folder = lang + '.lproj';
    const dir = join(root, 'App/App', folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'InfoPlist.strings'),
      entries
        .map(([key, text]) => JSON.stringify(key) + ' = ' + JSON.stringify(text[index]) + ';')
        .join('\n') + '\n',
    );
    const id = 'A0A0B1C2D3E4F5061234567' + (index + 2);
    children.push(id);
    references.push(
      '\t\t' +
        id +
        ' = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = ' +
        lang +
        '; path = ' +
        folder +
        '/InfoPlist.strings; sourceTree = "<group>"; };',
    );
  }
  insert(project, /\/\* End PBXFileReference section \*\//g, references.join('\n') + '\n$&');
  insert(
    project,
    /\/\* End PBXVariantGroup section \*\//g,
    '\t\t' +
      group +
      ' = {isa = PBXVariantGroup; children = (' +
      children.join(', ') +
      ',); name = InfoPlist.strings; sourceTree = "<group>"; };\n$&',
  );
  insert(
    project,
    /\/\* End PBXBuildFile section \*\//g,
    '\t\t' + resource + ' = {isa = PBXBuildFile; fileRef = ' + group + '; };\n$&',
  );
  insert(project, /\/\* Info\.plist \*\/,/g, '$&\n\t\t\t\t' + group + ' /* InfoPlist.strings */,');
  insert(
    project,
    /\/\* Main\.storyboard in Resources \*\/,/g,
    '$&\n\t\t\t\t' + resource + ' /* InfoPlist.strings in Resources */,',
  );
  insert(project, /knownRegions = \(/g, '$&\n\t\t\t\tar,');
}
