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

### 3. Telefondan kurulum (bilgisayar gerekmez): Termux ile

Telefon ve TV aynı Wi-Fi ağında olmalı. Bu yol webOS 4.x bir LG TV'de
denendi ve çalıştı; Aphanes ile kurulum aynı TV'de hata vermeden hiçbir şey
kurmadı.

1. Mimet IPTV'nin Release sayfasından `Mimet-IPTV-LG-webOS-<sürüm>.ipk`
   dosyasını telefona indirin. Tarayıcı dosyayı `.bin` uzantısıyla
   kaydederse, Dosyalar uygulamasında adını `Mimet-IPTV.ipk` olarak
   değiştirin.
2. Telefona **Termux**'u F-Droid'den kurun
   (<https://f-droid.org/packages/com.termux/>). Play Store sürümü eski
   olduğu için çalışmaz.
3. TV'deki Developer Mode uygulamasında **Key Server**'ı açın. Ekranda 6
   karakterlik bir Passphrase görünür.
4. Termux'ta aşağıdaki komutları sırayla çalıştırın:

   ```sh
   termux-setup-storage                      # depolama iznini onaylayın
   # Paket aynası "429" hatası verirse ana sunucuyu kullanın:
   echo "deb https://packages.termux.dev/apt/termux-main stable main" > $PREFIX/etc/apt/sources.list
   pkg update -y && pkg upgrade -y           # node'un çalışması için upgrade gerekli
   pkg install -y nodejs-lts
   npm install -g --force @webos-tools/cli   # Android'de EBADPLATFORM uyarısı yüzünden --force
   ares-setup-device -a tv -i "host=TV_IP_ADRESI" -i "port=9922" -i "username=prisoner"
   ares-novacom -d tv --getkey               # TV ekranındaki Passphrase'i girin
   ares-install -d tv ~/storage/downloads/Mimet-IPTV.ipk
   ares-launch -d tv com.mimet.iptv
   ```

   `ares-install` "Success" yazınca kurulum tamamdır. TV'nin uygulama
   listesinde **Mimet IPTV** görünür.

Yeni bir sürüm çıktığında yalnızca 1. adımı, ardından `ares-install` ve
`ares-launch` satırlarını tekrarlayın. Ayarlarınız ve kaynaklarınız korunur.

#### Telefondaki Mimet IPTV ile güncelleme (0.40.0 ve sonrası)

TV'de Mimet IPTV bir kez kurulduktan sonra Termux gerekmez:

1. TV'yi açın. Telefon ve TV aynı Wi-Fi ağında olmalı.
2. Android uygulamasında **TV kumandası** sayfasını açın, en alttaki
   **TV'yi güncelle** düğmesine basın.
3. İlk seferde TV'deki Developer Mode uygulamasında **Key Server**'ı açıp
   ekrandaki Passphrase'i telefona yazın. Sonraki güncellemelerde sorulmaz.

Telefon en yeni `.ipk` dosyasını indirir, doğrular, TV'ye kurar ve uygulamayı
açar. TV bulunamazsa IP adresini elle yazabilirsiniz. Bu yol çalışmazsa
yukarıdaki Termux komutları geçerlidir.

#### Aphanes (alternatif)

**Aphanes** (<https://github.com/symonxdd/aphanes/releases>) Android'den
TV'ye bağlanıp Geliştirici Modu süresini gösterir ve uzatabilir. Yerel `.ipk`
kurulumu bazı TV'lerde sessizce başarısız oluyor. O durumda yukarıdaki Termux
yolunu kullanın.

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

### Ana ekran widget'ı

Telefonun ana ekranında boş bir yere basılı tutup **Widget'lar → Mimet IPTV**
seçin. Widget, kaldığınız film ve bölümleri ve favori kanallarınızı gösterir;
dokununca doğrudan açılır. İçerik, uygulamanın ana sayfası açıldıkça yenilenir.
