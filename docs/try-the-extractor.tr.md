# zapscope'u bir SAP sisteminde deneme: adım adım kurulum ve kullanım

zapscope, gerçek ABAP kodu içeren üç açık kaynak depoda, yaklaşık 5.700 kaynak dosyasında çalıştırıldı. Dışa aktarma programı ise daha yeni: ABAP 7.00 sözdizimi denetiminden geçti, bir SAP sistemindeki ilk çalıştırması henüz yapılmadı. Bir sistemin kaydettiği SCMON listesinin okunması da aynı durumda. Bir geliştirme sistemine erişiminiz varsa aşağıdaki adımlar yaklaşık 15 dakikanızı alır ve ikisini de doğrular. Şimdiden teşekkürler.

English: [try-the-extractor.md](try-the-extractor.md)

## Başlamadan önce

Şunlara ihtiyacınız var:

- Bir SAP geliştirme sistemi: ECC 6.0 ya da daha yeni bir ABAP sürümü.
- Bu sistemde program oluşturabilen bir kullanıcı. ECC'de bunun için geliştirici anahtarı gerekir.
- SAP GUI (Windows ya da Java sürümü).
- Kendi bilgisayarınızda [Node.js](https://nodejs.org) 22 ya da daha yeni bir sürüm. Kuramıyorsanız 2. bölümü atlayabilirsiniz; 1. bölümün sonuçları tek başına da işe yarar.

Program yalnızca okuma yapar: nesne dizinini (`TADIR`, `TRDIR`, `TSTC`) ve kaynak kodu okur, dosyaları SAP GUI aracılığıyla bilgisayarınıza kaydeder. Sistemde hiçbir şeyi değiştirmez. Çalıştırmadan önce [kaynak kodunu](../extractor/zapscope_export.prog.abap) okumanızı öneririz; 500 satırdan kısadır.

## 1. bölüm: Kodu SAP'den dışa aktarma

1. SAP GUI ile geliştirme sistemine girin ve SE38 işlem kodunu açın.
2. Program adı olarak `ZAPSCOPE_EXPORT` yazın ve programı oluşturun. Tür olarak "Executable program" seçin, yerel nesne (`$TMP`) olarak kaydedin.
3. [Kaynak kodunun](../extractor/zapscope_export.prog.abap) tamamını kopyalayıp editöre yapıştırın. Bazı satırlar 72 karakterden uzundur; satırlar kesilirse Utilities → Settings → ABAP Editor yolundan "Front-End Editor" seçeneğine geçin.
4. Programı kaydedin ve etkinleştirin (Activate, Ctrl+F3). Hata çıkarsa mesajı ve satır numarasını not edin; bu bilgi bizim için çok değerlidir.
5. Programı F8 ile çalıştırın. Arka planda çalıştırmayın, çünkü dosyalar SAP GUI üzerinden yazılır.
6. Seçim ekranını doldurun:
   - **Object name:** Önerilen değerleri (`Z*`, `Y*` ve benzerleri) olduğu gibi bırakabilirsiniz.
   - **Package:** İlk denemede tek bir paket yazın; böylece program kısa sürede biter.
   - **Target folder on this PC:** F4 ile bilgisayarınızda boş bir klasör seçin.
7. Yeniden F8'e basın. SAP GUI, programın bilgisayarınıza dosya yazmasına izin verip vermediğinizi sorar. İzin verin ve kararınızın hatırlanmasını seçin; aksi hâlde aynı soru her dosya için yeniden gelir.
8. Program bittiğinde ekrana bir özet gelir: "Objects selected", "Objects exported", "Files written" ve altındaki satırlar. Bu ekranın görüntüsünü alın ya da sayıları not edin.

Seçtiğiniz klasörde artık `.abap` uzantılı kaynak dosyaları ile `zapscope-manifest.tsv` ve `zapscope-transactions.tsv` dosyaları bulunur.

## 2. bölüm: Klasörü bilgisayarınızda tarama

1. Node.js kurulu değilse [nodejs.org](https://nodejs.org) adresinden kurun.
2. Bir komut satırı açın (Windows'ta PowerShell, macOS'ta Terminal) ve sürümü denetleyin. Sonuç `v22` ya da daha büyük olmalıdır:

   ```sh
   node --version
   ```

3. Dışa aktardığınız klasörü taratın. Örnekteki klasör yolunun yerine kendi klasörünüzün yolunu yazın:

   ```sh
   npx zapscope "C:\zapscope-export"
   ```

   İlk çalıştırmada `npx`, zapscope paketini indirmek için onay ister; `y` yazıp Enter'a basın. Tarama bilgisayarınızda yapılır, kodunuz hiçbir yere gönderilmez.
4. Komut bittiğinde, komutu çalıştırdığınız klasörde `zapscope-report` adında bir klasör oluşur. İçindeki `report.html` dosyasını tarayıcıda açarak raporu görebilirsiniz.
5. Komut satırında beliren satırları kopyalayın. Bu satırlar yalnızca sayı içerir: dosya, nesne ve bulgu sayıları ile tahmini saat aralığı.

## 3. bölüm: Kullanım verisi (isteğe bağlı)

Erişebildiğiniz bir sistemde SCMON ya da SUSG verisi varsa:

1. Veriyi görüntüleyin ve listeyi yerel dosya olarak kaydedin. Biçim olarak "Unconverted" ya da "Text with Tabs" seçin.
2. Taramayı bu dosyayla yeniden çalıştırın:

   ```sh
   npx zapscope "C:\zapscope-export" --usage "C:\scmon-listesi.txt"
   ```

3. Komut satırında `Usage file:` ile başlayan satırı ve varsa uyarıları kopyalayın.

## 4. bölüm: Temizlik

SE38'de `ZAPSCOPE_EXPORT` programını silin. Dışa aktardığınız klasörü ve `zapscope-report` klasörünü işiniz bitince silebilirsiniz.

## Bizimle paylaşmanızı istediğimiz sonuçlar

Kaynak kodunuzu ya da nesne adlarınızı istemiyoruz. Paylaşmak istemediğiniz her bilgiyi çıkarabilirsiniz.

- SAP_BASIS sürümü ve destek paketi düzeyi (System → Status), sistemin Unicode olup olmadığı ve kullandığınız SAP GUI.
- Programın etkinleşip etkinleşmediği. Etkinleşmediyse hata mesajı ve satır numarası.
- Programın sonunda gösterdiği özet ekranı ve çalışmanın ne kadar sürdüğü.
- Kısa bir göz denetimi: Dışa aktarılan bir programı ve bir sınıfı açın. Kod eksiksiz mi? Yorum satırlarındaki ş, ğ, ü gibi harfler bozulmuş mu?
- zapscope'un komut satırına yazdığı satırlar (rapor dosyasının yolu hariç).
- Kullanım verisi denediyseniz: kaydettiğiniz listenin yalnızca başlık satırı (sütun adları) ile `Usage file:` satırı ve uyarılar.

Lütfen `report.html` dosyasını göndermeyin; bu dosya kodunuzdan alıntılar içerir.

Sonuçları herkese açık bir [issue](https://github.com/ozgursarioglan/zapscope/issues) açarak ya da [GitHub profili](https://github.com/ozgursarioglan) üzerinden proje sahibine özel olarak iletebilirsiniz.
