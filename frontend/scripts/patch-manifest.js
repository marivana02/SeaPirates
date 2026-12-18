const fs = require('fs');

const manifestPath = process.argv[2];
if (!manifestPath || !fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found:', manifestPath);
  process.exit(1);
}

let xml = fs.readFileSync(manifestPath, 'utf8');

if (!xml.includes('android:usesCleartextTraffic')) {
  xml = xml.replace('<application', '<application android:usesCleartextTraffic="true"');
}
if (!xml.includes('android:resizeableActivity')) {
  xml = xml.replace('<application', '<application android:resizeableActivity="true"');
}

const compatBlock = `
    <!-- Universal device compatibility (Xiaomi/Redmi/Poco/Tablets) -->
    <supports-screens
        android:smallScreens="true"
        android:normalScreens="true"
        android:largeScreens="true"
        android:xlargeScreens="true"
        android:anyDensity="true" />
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.hardware.faketouch" android:required="false" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.location" android:required="false" />
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />
    <uses-feature android:name="android.hardware.telephony" android:required="false" />
    <uses-feature android:name="android.hardware.wifi" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />
    <uses-feature android:name="android.hardware.bluetooth" android:required="false" />
    <uses-feature android:name="android.hardware.nfc" android:required="false" />
`;

if (!xml.includes('com.android.vending.BILLING')) {
  xml = xml.replace('</manifest>', '    <uses-permission android:name="com.android.vending.BILLING" />\n</manifest>');
}

if (!xml.includes('<supports-screens')) {
  xml = xml.replace('</manifest>', compatBlock + '</manifest>');
}

fs.writeFileSync(manifestPath, xml, 'utf8');
console.log('Patched AndroidManifest.xml cleanly:', manifestPath);
