# Rclone İndirici

Google Drive klasörlerini ve dosyalarını [rclone](https://rclone.org) ile **tek parça, zip'lenmeden** indiren küçük bir masaüstü uygulaması. macOS ve Windows 11'de çalışır.

Drive'ın tarayıcıdan büyük klasörleri parça parça zip'leyip indirmesi yerine, linki yapıştırırsın; klasör olduğu gibi diskine iner.

## Özellikler

- Drive klasör veya dosya linkini yapıştır / sürükle-bırak, birden fazla linki sıraya ekle
- Seçerek indirme: linkin içeriğini gör, istemediğin klasör veya dosyaları çıkar
- Hız sınırı (sınırsız, 1, 5 MB/sn veya özel), aynı anda inecek dosya sayısı (1–32)
- Canlı ilerleme: yüzde, inen/toplam boyut, hız, kalan süre, o an inen dosyalar
- Duraklat / devam et (inmiş dosyalar tekrar inmez), iptal
- Bitince doğrulama: Drive ile diskteki dosyalar karşılaştırılır, eksik veya farklı dosyalar listelenir
- Geçmiş: eski linkleri tekrar indir, linki kopyala, klasörü aç
- Açık / koyu / sistem teması

Drive'da hiçbir şey değiştirilmez: uygulama yalnızca `rclone copy` kullanır ve Drive bağlantısı salt okunur izinle kurulur.

## Kurulum

### macOS
1. rclone'u kur: `brew install rclone`
2. [Releases](../../releases) sayfasından `RcloneIndirici-x.y.z.dmg` dosyasını indir, aç ve uygulamayı **Uygulamalar** klasörüne sürükle.
3. Uygulama imzasız olduğu için ilk açılışta sağ tık → **Aç**.

### Windows 11
1. rclone'u kur: `winget install Rclone.Rclone`
2. [Releases](../../releases) sayfasından `RcloneIndirici-Setup-x.y.z.exe` dosyasını indir ve çalıştır. Kurulum masaüstü ve Başlat menüsü kısayolu oluşturur; "Uygulamalar"dan kaldırılabilir.
3. SmartScreen uyarısı çıkarsa **Ek bilgi → Yine de çalıştır** (uygulama imzasız).

Kurulum istemiyorsan `RcloneIndirici-win-x64-portable.zip` dosyasını çıkarıp `RcloneIndirici.exe`'yi doğrudan çalıştırabilirsin.

İstersen `rclone.exe` dosyasını `resources/vendor/` içine koyabilirsin; o zaman ayrıca rclone kurmana gerek kalmaz.

### Google Drive bağlantısı
Uygulama ilk açılışta Drive bağlı değilse **Drive'ı bağla** düğmesini gösterir; tarayıcıda Google girişi açılır. Zaten rclone kullanıyorsan mevcut `rclone.conf` dosyan otomatik kullanılır.

## Geliştirme

```bash
npm install
npm start
```

Paketleme:

```bash
./build-mac.sh        # dist/Rclone İndirici.app + dist/RcloneIndirici-x.y.z.dmg
npm run dist:win      # dist/RcloneIndirici-Setup-x.y.z.exe + taşınabilir zip (macOS'tan da çalışır)
```

Yapı: Electron (`src/main.js` ana süreç, `src/preload.js` köprü, `src/index.html` + `src/style.css` + `src/renderer.js` arayüz). Arayüz sandbox içinde, sıkı CSP ile çalışır; rclone yalnızca ana süreçten, kabuk kullanılmadan çağrılır.

## Lisans

MIT
