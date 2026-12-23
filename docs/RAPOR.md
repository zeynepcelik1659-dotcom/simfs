# İşletim Sistemleri — Proje Raporu

## SimFS: inode Tabanlı, Journaling Destekli Dosya Sistemi Simülatörü

**Konu:** Dosya sistemleri — klasör/dosya oluşturma, silme, izinler, inode yapısı
**Teslim:** Çalışan web uygulaması (bu depo) + bu rapor + [`README.md`](../README.md)

---

## 1. Amaç ve Yaklaşım

Bu projede amaç, bir dosya sisteminin **arayüzünü taklit etmek değil, kendisini yazmaktı**.
Ekranda bir klasör oluşturulduğunda arka planda gerçekten şunlar olur:

1. Yol bileşen bileşen çözülür ve her ara dizinde `x` (geçiş) izni denetlenir.
2. Hedef dizinde `w` (yazma) izni denetlenir.
3. Adın zaten var olup olmadığı, dizin girdileri taranarak kontrol edilir.
4. Journal'a `TX_BEGIN` yazılır ve superblock'un "temiz" biti sıfırlanır.
5. Inode bitmap'inde boş bir bit aranır ve 1 yapılır.
6. Yeni inode, umask uygulanmış modla yazılır.
7. Blok bitmap'inde boş bir veri bloğu bulunur ve 1 yapılır.
8. O bloğa `.` ve `..` girdileri **ikili biçimde** yazılır.
9. Ebeveyn dizinin veri bloğuna yeni girdi eklenir, `nlink` artırılır.
10. `TX_COMMIT` ve `CHECKPOINT` yazılır, superblock sayaçları güncellenir.

Bu adımların her biri arayüzde ayrı bir satır olarak, süresi ve etkilediği blok/inode
numaralarıyla birlikte görünür. Bunu mümkün kılan tasarım kararı, her sistem çağrısının bir
**JavaScript generator'ı** olarak yazılmasıdır: `yield` edilen her değer bir çekirdek adımıdır ve
o adım `yield` anında **gerçekten uygulanmıştır**. Böylece "adım adım oynat" özelliği önceden
kaydedilmiş bir animasyon değil, çekirdeğin duraklatılmış hâlidir.

---

## 2. Disk Yapısı

Sanal disk, sabit boyutlu blokların dizisidir (varsayılan 2048 × 512 bayt = 1 MB).
Yerleşim ext2'nin sadeleştirilmiş bir modelidir:

| Bölge | Blok | Görevi |
|---|---|---|
| Superblock | 0 | Sihirli sayı, blok/inode sayıları, boş sayaçlar, "temiz" biti, aktif strateji |
| Journal superblock | 1 | Günlük alanının başlığı |
| Journal | 2–17 | Write-ahead log (dairesel tampon) |
| Inode bitmap | 18 | Bit başına bir inode: 1 = dolu |
| Blok bitmap | 19 | Bit başına bir blok: 1 = dolu |
| Inode tablosu | 20–115 | 192 inode × 256 bayt |
| Veri blokları | 116–2047 | Dosya içerikleri, dizin girdileri, dolaylı bloklar |

**Neden bitmap?** Boş alan takibi için bitmap, blok başına yalnızca 1 bit harcar: 1 MB'lık disk
için 2048 bit = 256 bayt. Alternatifi olan bağlı boş liste, boş blokların kendisini işaretçi
zinciri olarak kullanır ve bitişik alan aramayı imkânsıza yakın hâle getirir. Bitişik tahsis
stratejisini destekleyebilmek için bitmap zorunluydu (`findFreeRun` fonksiyonu).

---

## 3. Inode Nedir, Neden Vardır?

Inode bir dosyanın **kimlik kartıdır**. İçinde dosyanın **adı yoktur** — ad, o dosyayı gösteren
dizin girdisinde tutulur. Bu ayrım dosya sisteminin en zarif tasarım kararıdır ve şu sonuçları
doğurur:

- **Hard link mümkün olur.** Birden çok dizin girdisi aynı inode numarasını gösterebilir.
  `nlink` sayacı kaç girdinin gösterdiğini tutar.
- **Yeniden adlandırma O(1)'dir.** Yalnızca dizin girdisindeki ad alanı değişir; veri blokları
  kıpırdamaz. Simülatörde bir dosyayı taşıdığınızda blok listesinin aynı kaldığını
  Özellikler penceresinden doğrulayabilirsiniz.
- **Silmek her zaman silmez.** `unlink` çağrısı önce girdiyi kaldırır, `nlink`'i bir azaltır ve
  **ancak sıfıra düşerse** blokları ve inode'u serbest bırakır. UNIX'te çağrının adının `delete`
  değil `unlink` olmasının sebebi budur.

### Blok işaretçileri ve dolaylı bloklar

Inode 12 adet **doğrudan** işaretçi tutar. 512 baytlık bloklarla bu 6 KB'a kadar dosyaları
kapsar. Daha büyük dosyalarda:

- **Tek dolaylı blok:** Bir blok tamamen adres tutmaya ayrılır. 512 / 4 = 128 adres → 64 KB ek kapasite.
- **Çift dolaylı blok:** 128 adet dolaylı bloğun adresini tutar → 128 × 128 × 512 B ≈ 8 MB.

Bu tasarımın getirisi, **küçük dosyaların hiç ek maliyet ödememesidir**: 1 KB'lık bir dosya
yalnızca 2 blok kullanır. Büyük dosyalar ise ek meta veri bloğu bedelini öder. Simülatörde
editöre 7 KB metin yazıp kaydettiğinizde işlem günlüğünde şu satır belirir:

> *TEK DOLAYLI blok devreye girdi (blok 143) — Dosya 12 doğrudan işaretçiyi aştı.
> Blok 143 artık 2 adet veri bloğunun adresini tutuyor. Dolaylı blok da diskte yer kaplar!*

### Dizinler de dosyadır

Bir dizinin "içeriği" `(inode numarası, tür, ad uzunluğu, ad)` kayıtlarından oluşan bir bayt
dizisidir ve normal veri bloklarında saklanır. Her dizin oluşturulduğunda otomatik olarak iki
girdi yazılır: `.` (kendisi) ve `..` (ebeveyn). Bu yüzden **yeni bir dizin ebeveyninin `nlink`
değerini 1 artırır** — çünkü ebeveyni gösteren yeni bir `..` girdisi doğmuştur. Boş bir dizinin
`nlink` değeri 2'dir (`.` girdisi + ebeveynindeki adı).

---

## 4. İzin Modeli

### Algoritma

```
uid == 0 (root)              → izin ver, dur
inode.uid == süreç uid       → SAHİP bitlerini kullan, dur
inode.gid süreç gruplarında  → GRUP bitlerini kullan, dur
aksi hâlde                   → DİĞER bitlerini kullan
```

Kritik nokta: **seçilen sınıfın bitleri yetmezse alt sınıflara bakılmaz.** Bir dosyanın sahibi
sizseniz ve sahip bitlerinde `r` yoksa, grup `r` verse bile okuyamazsınız. Simülatörde bu davranış
`chmod 060 dosya` ile denenebilir ve reddedilme gerekçesi günlükte yazar:

> *SAHİP sınıfı seçildi (inode.uid(1000) = süreç uid(1000)); bitler = rw-;
> istenen okuma (r) → izin YOK ✗*

Bu, gerçek çekirdeğin davranışıdır ve öğrencilerin en sık yanlış tahmin ettiği kuraldır.

### Dizinlerde bitlerin anlamı değişir

| Bit | Dizindeki anlamı | Denenebilir senaryo |
|---|---|---|
| `r` | İçeriği listeleme | `chmod 311` → `ls` başarısız, ama bilinen dosya açılabilir |
| `w` | İçinde oluşturma/silme | `chmod 555` → `touch` `EACCES` verir |
| `x` | İçinden geçme | `chmod 644` → alt dosyaya erişim `EACCES` |

`w` izninin dizine ait olması önemli bir sonuç doğurur: **bir dosyayı silmek için o dosyaya değil,
onu içeren dizine yazma iznine ihtiyacınız vardır.** Çünkü silme işlemi dosyayı değil, dizin
girdisini değiştirir.

### Özel bitler

- **sticky bit (`t`)** — Sticky işaretli bir dizinde (klasik örnek `/tmp`) bir girdiyi yalnızca
  girdinin sahibi, dizinin sahibi veya root silebilir. Bu olmasaydı herkese açık `/tmp` dizininde
  herkes birbirinin dosyasını silebilirdi. Simülatörde `/tmp` `drwxrwxrwt` olarak gelir ve
  başkasının dosyasını silmeye kalkarsanız gerekçesiyle reddedilirsiniz.
- **setgid dizin** — İçinde oluşturulan dosyalar dizinin grubunu miras alır. Ortak proje
  dizinlerinde grup çalışmasını mümkün kılar.
- **setuid** — Çalıştırılabilir dosyanın sahibinin yetkisiyle çalışmasını sağlar (`passwd`
  komutunun klasik örneği).
- **umask** — Yeni dosyalarda hangi izinlerin *kaldırılacağını* belirler. `umask 022` ile
  istenen `0666` mod `0644`e düşer. Bu bir izin değil, bir **maskedir**.

### chmod ve chown neden farklı yetki ister?

`chmod`'u dosyanın sahibi veya root yapabilir. `chown` (sahip değiştirme) ise **yalnızca root'a**
açıktır. Sebep kotadır: kullanıcılar dosyalarını başkasına devredebilseydi, disk kotalarını
başkasının hesabına yazarak delerlerdi. Simülatörde kota (`EDQUOT`) uygulandığı için bu kural
somut bir anlam taşır.

---

## 5. Journaling ve Çökme Kurtarma

### Sorun

Bir `mkdir` işlemi tek bir atomik yazma değildir; en az üç ayrı yapıyı değiştirir: inode bitmap'i,
inode tablosu ve ebeveyn dizinin veri bloğu. Bu adımların ortasında elektrik kesilirse dosya
sistemi **tutarsız** kalır:

- Inode ayrıldı ama dizin girdisi yazılmadı → **yetim inode** (yer kaplar, kimse ulaşamaz)
- Blok ayrıldı ama inode'a bağlanmadı → **kayıp blok** (disk sızıntısı)
- `nlink` yanlış → düşükse veri kaybı, yüksekse alan sızıntısı

### Çözüm: Write-Ahead Logging

Değişiklikler diske uygulanmadan **önce** günlüğe yazılır:

```
TX_BEGIN  →  BLOCK_IMAGE / INODE_IMAGE (eski görüntüler)  →  TX_COMMIT  →  CHECKPOINT
```

Yeniden açılışta superblock'un "temiz" biti 0 ise kurtarma çalışır:

- **COMMIT görülmemişse** işlem yarım kalmıştır → eski görüntüler geri yüklenir (**undo**),
  dosya sistemi işlem öncesi hâline döner.
- **COMMIT görülmüşse** işlem kalıcıdır → ileri sarılır (**redo**).

Her iki durumda da sonuç **tutarlıdır**. Journaling verinin kaybolmayacağını garanti etmez;
**meta verinin tutarlı kalacağını** garanti eder. Aradaki fark önemlidir.

### Deney

Simülatör bu farkı doğrudan gösterir:

| Senaryo | Sonuç |
|---|---|
| Journaling **açık** + COMMIT öncesi çökme | Replay geri alır, `fsck` temiz rapor verir |
| Journaling **kapalı** + inode tahsisi sonrası çökme | `fsck`: `ORPHAN_INODE` + `NLINK_MISMATCH` |

İkinci senaryoda `fsck --repair` yetim inode'u serbest bırakır, `nlink` sayaçlarını yeniden sayar
ve bitmap'leri gerçek duruma göre onarır — ama bu işlem tüm diski taramayı gerektirir.
Journaling'in asıl kazancı **kurtarma süresidir**: günlük yalnızca son işlemleri içerdiği için
saniyeler sürer, `fsck` ise disk boyutuyla orantılıdır.

### fsck'in beş geçişi

1. **Superblock** — sihirli sayı ve "temiz" biti
2. **Erişilebilirlik** — kökten dizin ağacı gezilir; ulaşılamayan inode'lar yetimdir
3. **nlink** — her inode'a kaç girdinin işaret ettiği sayılır, sayaçla karşılaştırılır
4. **Blok tahsisi** — çift tahsis (cross-linked), kayıp blok, bitmap uyuşmazlığı
5. **Sayaçlar** — superblock'taki boş blok/inode sayıları gerçekle karşılaştırılır

---

## 6. Disk Tahsis Stratejileri

| Strateji | Avantaj | Dezavantaj | Simülatörde gözlem |
|---|---|---|---|
| **Bitişik** | En hızlı sıralı okuma; tek adres + uzunluk yeter | Dosya büyüyünce taşınmalı; **dış parçalanma** | Toplam boş alan yeterliyken bile `ENOSPC`: "en büyük boş dizi 9 blok" |
| **Bağlı** | Parçalanma sorunu yok, dosya sınırsız büyür | Rastgele erişim O(n); her blokta 4 bayt işaretçi kaybı | Yararlı yük 512 → 508 bayta düşer |
| **İndeksli** | Rastgele erişim hızlı, büyüme esnek | Küçük ek meta veri (dolaylı bloklar) | 12 bloğu aşınca dolaylı blok belirir |

### İki parçalanma türü

- **İç parçalanma (internal):** Son blokta kullanılmayan alan. 7000 baytlık dosya 14 blok
  (7168 bayt) kullanır → 168 bayt boşa gider. Blok boyutu büyüdükçe artar.
- **Dış parçalanma (external):** Boş alan var ama ardışık değil. Yalnızca bitişik tahsiste
  ölümcüldür. Simülatörde parçalanma yüzdesi ve "en büyük bitişik boş alan" canlı gösterilir.

**Defrag**, tüm dosyaları diskin başından itibaren yeniden yerleştirerek her ikisini de azaltır;
işlem sonrası `fsck` ile veri bütünlüğü doğrulanır (birim testi bunu kontrol eder).

---

## 7. inode ile FAT Karşılaştırması

| Ölçüt | inode (UNIX/ext2) | FAT |
|---|---|---|
| Meta veri | Her dosyanın kendi inode'unda | Tek merkezî tabloda |
| Sahiplik/izin | Var (uid, gid, 12 bit mod) | Yok (yalnızca öznitelik bitleri) |
| Hard link | Var (`nlink` sayacı) | Yok |
| Rastgele erişim | İşaretçilerden hesaplanır | Zincir baştan yürünür |
| Ölçeklenme | Tablo sabit, dolaylı bloklar eklenir | FAT disk boyutuyla orantılı büyür ve bellekte tutulur |
| Bozulma etkisi | Bir inode bozulursa bir dosya etkilenir | FAT bozulursa tüm disk (bu yüzden 2 kopya) |

Simülatörün **Karşılaştırma** sekmesi, o anki diskin blok zincirlerinden türetilmiş bir FAT
tablosu üretir: "aynı içerik FAT ile saklansaydı tablo şöyle olurdu". Ayrıca "bağlı" tahsis
stratejisi seçildiğinde çekirdek gerçekten her bloğun son 4 baytına sonraki bloğun adresini
yazar — yani FAT'ın zincir mantığını blok içinde uygular.

---

## 8. Kullanıcı Yönetimi ve Güvenlik

- Parolalar **PBKDF2-SHA256, 100.000 tur, 16 baytlık rastgele tuz** ile türetilir ve sabit zamanlı
  karşılaştırılır. Düz metin hiçbir yerde saklanmaz. Tuz kullanımı, aynı parolayı seçen iki
  kullanıcının aynı özeti üretmesini ve gökkuşağı tablosu saldırılarını engeller; yüksek tur
  sayısı kaba kuvvet denemesini pahalılaştırır.
- Beş hatalı denemeden sonra hesap 60 saniye kilitlenir (kaba kuvvete karşı hız sınırı).
- İlk kayıt olan hesap **uid 0** olur; sonrakiler 1000'den başlar. Her kullanıcı için kendi adında
  bir birincil grup açılır (Debian geleneği) — bu, varsayılan `umask 002` ile güvenli grup
  paylaşımını mümkün kılar.
- `sudo` ile alınan geçici root yetkisinin **her kullanımı denetim (audit) günlüğüne** yazılır.
  Gerçek sistemlerde de yetki yükseltme izlenebilir olmalıdır.
- Kullanıcı silindiğinde ev dizini **diskte kalır** ve sahibi artık var olmayan bir uid olur.
  Bu bilinçli bir modelleme tercihidir: gerçek sistemlerde de `userdel` ev dizinini silmez,
  bunun için `userdel -r` gerekir.

---

## 9. Doğrulama

Çekirdek, arayüzden tamamen bağımsız 52 birim testiyle doğrulanmıştır (`npm test`).
Kapsanan davranışlar:

- Kök dizinin `nlink=2` ile oluşması, `.`/`..` girdilerinin doğruluğu
- `mkdir`'in ebeveyn `nlink`'ini artırması, `EEXIST` ve `ENOENT`
- umask'in modu maskelemesi; boş dosyanın inode tüketip blok tüketmemesi
- Blok sayısının içerikten doğru hesaplanması; 12 bloğu aşınca dolaylı bloğun devreye girmesi
- Yeniden yazmanın eski blokları serbest bırakması; `ENOSPC` ve `EDQUOT`
- Bitişik tahsiste blokların ardışıklığı; bağlı tahsiste 508 baytlık yararlı yük
- İzin matrisi: dizin `w`/`x`/`r` senaryoları, sahip sınıfının alt sınıflara düşmemesi,
  root ve sudo muafiyeti, `chmod`/`chown` yetki ayrımı, sticky bit, setgid mirası
- Hard link'in yeni inode açmaması; son ad silinince kaynakların serbest kalması
- Sembolik bağ çözümlemesi ve `ELOOP`
- Taşımada inode ve blokların korunması, `..` girdisinin ve `nlink`'lerin düzeltilmesi
- Journal geri alma; journaling kapalıyken çökmenin yetim inode bırakması ve `fsck --repair`
  sonrası diskin tutarlı hâle gelmesi
- Defrag sonrası parçalanmanın azalması ve tüm dosya içeriklerinin korunması
- `Stepper`'ın her `next()` çağrısında yalnızca bir adım uygulaması

Ayrıca uygulama, `tsc --noEmit` (strict) ve ESLint denetimlerinden hatasız geçer ve üretim
derlemesi başarıyla tamamlanır.

---

## 10. Sonuç

Proje, dosya sistemi kavramlarını anlatmak yerine **çalıştırarak gösterir**. Bir öğrenci
"inode nedir?" sorusuna sözlü bir tanım yerine şunları yaparak cevap verebilir: bir dosya
oluşturur, inode numarasını görür, ikinci bir ad bağlar ve `nlink`'in 2'ye çıktığını izler,
ilk adı siler ve verinin durduğunu görür, sonra ikinci adı da silip blokların bitmap'te
boşaldığını gözlemler.

En öğretici bölüm, journaling'in açık ve kapalı hâlde aynı çökmenin farklı sonuçlar
doğurmasıdır: soyut bir "güvenilirlik" tartışması, ekranda `ORPHAN_INODE` satırına dönüşür.

---

## Kaynakça

1. Silberschatz, A., Galvin, P. B., Gagne, G. — *Operating System Concepts*, 10. baskı;
   Bölüm 13–15 (File-System Interface, Implementation, Internals).
2. Tanenbaum, A. S., Bos, H. — *Modern Operating Systems*, 4. baskı; Bölüm 4 (File Systems).
3. Arpaci-Dusseau, R. & A. — *Operating Systems: Three Easy Pieces*; Bölüm 39–42
   (Files and Directories, File System Implementation, FFS, Crash Consistency: FSCK and Journaling).
4. Card, R., Ts'o, T., Tweedie, S. — "Design and Implementation of the Second Extended Filesystem",
   Proceedings of the First Dutch International Symposium on Linux, 1994.
5. Linux `man` sayfaları: `inode(7)`, `path_resolution(7)`, `chmod(2)`, `unlink(2)`, `link(2)`,
   `stat(2)`, `umask(2)`, `credentials(7)`.
