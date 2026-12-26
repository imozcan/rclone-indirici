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
Zaten rclone ile Drive kullanıyorsan bir şey yapmana gerek yok; mevcut `rclone.conf` dosyan otomatik kullanılır.

İlk kez bağlanıyorsan Google'da **kendi uygulama kimliğini** (Client ID) oluşturman gerekir. Ücretsizdir ve bir kez yapılır. Eskiden rclone'un ortak kimliği yetiyordu, ama rclone bu kimliğin [2026 içinde kapatılacağını](https://rclone.org/drive/#making-your-own-client-id) duyurdu.

#### 1. Google'da uygulama oluştur

Google bu ekranların adlarını ve yerlerini zaman zaman değiştirir; takılırsan [rclone'un güncel yönergesine](https://rclone.org/drive/#making-your-own-client-id) bak.

1. [Google Cloud Console](https://console.cloud.google.com/)'a gir. Hangi Google hesabı olduğu fark etmez.
2. Üstten **yeni bir proje** oluştur (ör. `rclone`) ve onu seç.
3. **APIs & Services → Enable APIs and services** bölümünde **Google Drive API**'yi bul, **Enable** de.
4. **OAuth consent screen → Get started**: uygulama adı (ör. `rclone`), destek e-postası olarak kendi adresin, Audience için **External**, iletişim için yine kendi adresin. **Create** de.
5. **Data Access → Add or remove scopes**: `https://www.googleapis.com/auth/drive.readonly` iznini ekle ve kaydet. Uygulama indirme için yalnızca bu okuma iznini ister.
6. **Audience → Add users**: Drive'ına erişeceğin Google hesabını test kullanıcısı olarak ekle.
7. **Overview → Create OAuth client**: tür olarak **Desktop app** seç, **Create** de. Çıkan **Client ID** ve **Client Secret** değerlerini kopyala.
8. **Audience → Publish app** de ve onayla. Uygulama "Testing" durumunda kalırsa Google izni **7 günde bir** düşürür ve yeniden giriş yapman gerekir.
   Düğme pasifse Google, **Branding** bölümünde bir ana sayfa ve gizlilik politikası adresi istiyordur; ücretsiz bir GitHub Pages sayfası yeterli.

Kişisel kullanımda (100 kullanıcının altında) Google'ın doğrulama sürecine girmen gerekmez.

#### 2. Uygulamayı bağla

1. Rclone İndirici'yi aç. Drive bağlı değilse üstte **Google Drive bağlı değil** kartı çıkar.
2. Client ID ve Client Secret'ı yapıştır, **Drive'ı bağla**'ya bas.
3. Açılan tarayıcıda Google hesabını seç. **"Google bu uygulamayı doğrulamadı"** uyarısı normaldir, çünkü uygulama senin: **Gelişmiş → … uygulamasına git** de ve izin ver.

Alanlar uygulamanda yoksa (2.1.0 ve öncesi) aynı işi terminalde `rclone config` ile yap: `n` (yeni) → ad `gdrive` → tür `drive` → Client ID ve Secret → scope `drive.readonly` → kalan sorularda Enter → tarayıcıda giriş.

#### 3. Başka bilgisayara taşı

Aynı bağlantıyı ikinci bilgisayarda kullanmak için `rclone.conf` dosyasını kopyalaman yeterli:

- macOS: `~/.config/rclone/rclone.conf`
- Windows: `%APPDATA%\rclone\rclone.conf`

> **Dikkat:** `rclone.conf` ve Client Secret, Drive'ına erişim sağlar. Parola gibi sakla; kimseyle paylaşma, GitHub'a yükleme.

#### Sık karşılaşılan sorunlar

| Belirti | Çözüm |
|---|---|
| `access_denied` / erişim engellendi | Hesabı **Audience**'ta test kullanıcısı olarak ekle ya da uygulamayı yayınla (adım 6 ve 8) |
| Bir hafta sonra `invalid_grant` / token hatası | Uygulama "Testing"de kalmış: yayınla (adım 8), sonra `rclone config reconnect gdrive:` çalıştır |
| `accessNotConfigured` / Drive API kapalı | Google Drive API'yi etkinleştir (adım 3), birkaç dakika bekle |
| Klasöre erişilemiyor | Link, bağladığın Google hesabıyla paylaşılmış ya da "bağlantıya sahip herkes"e açık olmalı |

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
