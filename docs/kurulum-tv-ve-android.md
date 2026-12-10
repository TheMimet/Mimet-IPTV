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

### 3. Telefondan kurulum (bilgisayar gerekmez)

Telefon ve TV aynı Wi-Fi ağında olmalı.

1. Android telefona **Aphanes** uygulamasını kurun (açık kaynaklı webOS
   Geliştirici Modu yöneticisi):
   <https://github.com/symonxdd/aphanes/releases> → en yeni Android
   sürümündeki `.apk` dosyası. Android "bilinmeyen kaynak" uyarısı verirse
   izin verin.
2. Mimet IPTV'nin Release sayfasından `Mimet-IPTV-LG-webOS-<sürüm>.ipk`
   dosyasını telefona indirin.
3. TV'de Developer Mode uygulamasında **Key Server** açıkken Aphanes'te TV'yi
   ekleyin (TV'nin IP adresi; istenirse ekrandaki Passphrase).
4. Aphanes'te **yerel IPK kur** seçeneğiyle indirdiğiniz `.ipk` dosyasını
   seçin. TV'nin uygulama listesinde **Mimet IPTV** görünür.

Yeni bir sürüm çıktığında 2. ve 4. adımları tekrarlayın; ayarlarınız ve
kaynaklarınız korunur.

#### Aphanes çalışmazsa: Termux ile

1. Telefona **Termux**'u F-Droid'den kurun (<https://f-droid.org/packages/com.termux/>).
2. Termux'ta:

   ```sh
   pkg install nodejs
   npm install -g @webos-tools/cli
   termux-setup-storage
   ares-setup-device -a tv -i "host=TV_IP_ADRESI" -i "port=9922" -i "username=prisoner"
   ares-novacom --device tv --getkey      # TV ekranındaki Passphrase'i girin
   ares-install --device tv ~/storage/downloads/Mimet-IPTV-LG-webOS-<sürüm>.ipk
   ```

#### Bilgisayar varsa

**webOS Dev Manager** (<https://github.com/webosbrew/dev-manager-desktop/releases/latest>,
Windows için `...x64.msi`) ile TV'yi ekleyip **Apps → Install** ile `.ipk`
dosyasını seçmek de aynı işi görür.

### Geliştirici Modu süresi

Geliştirici Modu sınırlı süre açık kalır; kalan süre TV'deki Developer Mode
uygulamasında **Remain Session** satırında görünür. Süre dolarsa TV, bu yolla
kurulan uygulamaları kaldırır. Bunu önlemek için süre bitmeden TV'de
Developer Mode uygulamasını açıp **EXTEND** düğmesine basın (TV internete bağlı
olmalı). Aphanes de kalan süreyi gösterir ve telefondan uzatabilir. Süre
tamamen dolduktan sonra uzatılamaz; o zaman uygulamayı yeniden kurmanız
gerekir.

### TV'de kullanım

- İlk açılışta **Kaynaklar → XTREAM** ile sunucu adresi, kullanıcı adı ve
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
