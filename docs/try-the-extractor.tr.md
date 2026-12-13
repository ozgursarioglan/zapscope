# Extractor'ı bir SAP sisteminde denemek

Extractor ve SCMON listelerinin okunması bugüne kadar gerçek bir sistemde çalışmadı. Bir geliştirme sistemine erişiminiz varsa yaklaşık 15 dakikanız bunu netleştirir. Teşekkürler.

English: [try-the-extractor.md](try-the-extractor.md)

## Gerekenler

- Bir geliştirme sistemi (ECC 6.0 ya da daha yeni bir ABAP sürümü) ve orada program oluşturabilen bir kullanıcı. ECC'de bu, geliştirici anahtarı olan kullanıcı demek.
- SAP GUI (Windows ya da Java).
- 3. adım için bilgisayarınızda [Node.js](https://nodejs.org) 22 ya da daha yenisi.

## Program ne yapıyor

Nesne dizinini okur (`TADIR`, `TRDIR`, `TSTC`), kaynak kodu `READ REPORT` ile okur ve dosyaları SAP GUI üzerinden bilgisayarınıza kaydeder. Sistemde hiçbir şeyi değiştirmez. Çalıştırmadan önce lütfen [kaynağı](../extractor/zapscope_export.prog.abap) okuyun; 500 satırdan kısa.

## Adımlar

1. **Programı oluşturun.** SE38'de `ZAPSCOPE_EXPORT` adında çalıştırılabilir bir programı yerel nesne (`$TMP`) olarak oluşturun, kaynağı yapıştırın ve etkinleştirin. Bazı satırlar 72 karakterden uzun; bu yüzden front-end editörü kullanın (Utilities → Settings → ABAP Editor).
2. **Ön planda çalıştırın.** İlk denemede tek bir paket girin ki çabuk bitsin. Hedef klasörü F4 ile seçin. SAP GUI programın dosya yazmasına izin verip vermediğinizi sorduğunda izin verin ve kararı hatırlamasını seçin; yoksa her dosya için yeniden sorar.
3. **Klasörü taratın.**

   ```sh
   npx zapscope hedef/klasor
   ```

4. **Varsa kullanım verisi.** SCMON ya da SUSG verisini görüntüleyin, listeyi yerel dosya olarak kaydedin (dönüştürülmemiş ya da sekmeli metin), sonra çalıştırın:

   ```sh
   npx zapscope hedef/klasor --usage liste.txt
   ```

5. **Temizlik.** SE38'de `ZAPSCOPE_EXPORT` programını silin.

## Geri gönderilecekler

Kaynak kod ve nesne adı gerekmiyor. Paylaşmak istemediğiniz her şeyi çıkarın.

- SAP_BASIS sürümü ve destek paketi (System → Status), sistemin Unicode olup olmadığı ve hangi SAP GUI'yi kullandığınız.
- Program etkinleşti mi? Etkinleşmediyse hata mesajı ve satır numarası.
- Programın sonunda gösterdiği liste: seçilen nesne, dışa aktarılan nesne, yazılan dosya sayıları ve altındaki satırlar.
- Çalışmanın ne kadar sürdüğü.
- Dışa aktarılan bir program ve bir sınıfta göz kontrolü: kod eksiksiz mi, yorumlardaki ş, ğ, ü gibi harfler bozulmuş mu?
- zapscope'un konsola yazdığı satırlar, rapor yolu hariç. Yalnızca sayı içerirler.
- Kullanım verisi için: kaydedilen listenin başlık satırı (sütun adları) ve zapscope'un yazdığı `Usage file:` satırı ile uyarılar.

`report.html` dosyasını göndermeyin: kodunuzdan alıntılar içerir.

Sonuçları herkese açık bir [issue](https://github.com/ozgursarioglan/zapscope/issues) olarak ya da [GitHub profili](https://github.com/ozgursarioglan) üzerinden projenin sahibine özel olarak iletin.
