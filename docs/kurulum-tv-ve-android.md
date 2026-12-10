# Mimet IPTV: LG TV ve Android kurulumu

Her sürümün GitHub Release sayfasında üç dosya bulunur:

| Dosya | Nereye |
| --- | --- |
| `mimet-iptv-<sürüm>-windows-x64-setup.exe` | Windows bilgisayar |
| `Mimet-IPTV-LG-webOS-<sürüm>.ipk` | LG akıllı TV (webOS 4.5 ve sonrası) |
| `Mimet-IPTV-Android-<sürüm>.apk` | Android telefon ve tablet |

## LG TV (webOS)

LG, mağaza dışı uygulamaları yalnızca **Geliştirici Modu** ile kurdurur. Bu
yöntem ücretsizdir ve TV'ye zarar vermez.

### 1. LG geliştirici hesabı (bir kez)

1. Bilgisayarda <https://webostv.developer.lge.com> adresine girip ücretsiz
   hesap açın (sağ üstte *Sign In* → *Create Account*).

### 2. TV'de Geliştirici Modu (bir kez)

1. TV'de **LG Content Store**'u açın, **Developer Mode** uygulamasını arayıp
   kurun.
2. Uygulamayı açın, LG geliştirici hesabınızla giriş yapın.
3. **Dev Mode Status** düğmesini açın; TV yeniden başlar.
4. Developer Mode uygulamasını tekrar açın ve **Key Server** düğmesini açın.
   Ekranda TV'nin **IP adresi** ve bir **Passphrase** (6 karakter) görünür.

### 3. Bilgisayardan kurulum

1. Bilgisayara **webOS Dev Manager**'ı kurun:
   <https://github.com/webosbrew/dev-manager-desktop/releases/latest> →
   `...x64.msi` dosyası.
2. Programı açın, **Add Device** ile TV'yi ekleyin: TV'nin IP adresini ve
   Passphrase'i girin (bilgisayar ve TV aynı ağda olmalı).
3. **Apps** sekmesinde **Install** (veya sürükle-bırak) ile
   `Mimet-IPTV-LG-webOS-<sürüm>.ipk` dosyasını seçin.
4. TV'nin uygulama listesinde **Mimet IPTV** görünür.

Yeni bir sürüm çıktığında sadece 3. adımı tekrarlayın; ayarlarınız ve
kaynaklarınız korunur.

### Geliştirici Modu süresi

Geliştirici Modu oturumu yaklaşık 50 gün sürer. Süre dolarsa TV, bu yolla
kurulan uygulamaları kaldırır. Bunu önlemek için ara sıra TV'de Developer
Mode uygulamasını açıp **Extend** düğmesine basın. webOS Dev Manager da süreyi
gösterir ve uzatabilir.

### TV'de kullanım

- İlk açılışta **Sources → Xtream** ile sunucu adresi, kullanıcı adı ve
  şifreyi girin (M3U bağlantınızdaki `get.php?username=...&password=...`
  bilgileri).
- Film veya dizi oynarken alt çubukta **Ses** ve **Altyazı** düğmeleri
  görünür. Her basışta bir sonraki dublaj / altyazı seçilir; seçtiğiniz dil
  sonraki içeriklerde otomatik uygulanır.
- Altyazılar TV'nin kendi oynatıcısıyla gösterilir (MKV içindeki metin
  altyazıları). Resim tabanlı altyazılar (PGS) TV'ye göre çalışmayabilir.

## Android telefon

1. Telefonda Release sayfasından `Mimet-IPTV-Android-<sürüm>.apk` dosyasını
   indirin.
2. Dosyayı açın. Android "bilinmeyen kaynak" uyarısı verirse tarayıcıya
   (Chrome) **bu kaynaktan yüklemeye izin ver** iznini verin.
3. **Mimet IPTV**'yi açın, masaüstündeki gibi Xtream kaynağınızı ekleyin.

Filmler ve diziler otomatik olarak yerleşik oynatıcıda açılır. Üst
çubuktaki **Ses** ve **Altyazı** düğmeleriyle dublaj ve altyazı seçilir.
Geri tuşu uygulamaya döner. Yeni sürümü kurmak için yeni APK'yı aynı şekilde
açmanız yeterli; veriler korunur.
