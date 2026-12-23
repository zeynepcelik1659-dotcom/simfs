# SimFS — Dosya Sistemi Simülatörü

**İşletim Sistemleri dersi projesi** · Klasör/dosya oluşturma, silme, izinler, inode yapısı
· Journaling, çökme kurtarma, disk tahsis stratejileri, kullanıcı yetkilendirme

Tarayıcıda çalışan, **gerçek bir dosya sistemi çekirdeği** barındıran etkileşimli simülatör.
Butona basınca "dosya oluşturuldu" yazısı çıkmaz — gerçekten inode tahsis edilir, blok bitmap'i
güncellenir, dizin girdisi yazılır ve journal kaydı düşülür. Tüm bu adımlar canlı olarak izlenir.

![SimFS: terminal, dosya ağacı ve canlı izleme paneli](docs/simfs-terminal.png)

Tasarım kararları ve kavramların anlatımı: [proje raporu](docs/RAPOR.md)

---

## Kurulum ve çalıştırma

Gereken: [Node.js](https://nodejs.org) 20.9 ya da üstü.

```bash
npm install
npm run dev
```

Ardından tarayıcıdan <http://localhost:3000> adresini açın.

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Geliştirme sunucusu (localhost:3000) |
| `npm run build` | Üretim derlemesi |
| `npm test` | Çekirdek birim testleri (52 test) |
| `npm run typecheck` | TypeScript denetimi |
| `npm run lint` | ESLint |

Kurulum gerektiren bir veritabanı veya sunucu **yoktur**. Disk imajı ve kullanıcı hesapları
tarayıcının IndexedDB'sinde saklanır; sayfayı yenileseniz de dosya sisteminiz kaldığı yerden devam eder.

---

## İlk adımlar

1. **Kayıt olun.** Sistemdeki ilk hesap otomatik olarak **uid 0 (root)** olur. Kayıt sırasında
   `/home/<kullanıcı>` dizini gerçekten oluşturulur (mkdir → chown → chmod 0700) ve bu adımlar
   sağ paneldeki işlem günlüğüne yazılır.
2. **Rehberli turu çalıştırın** (üst bardaki ✨ düğmesi). 9 adımda inode, dolaylı blok, izinler,
   hard link, çökme ve fsck konularını gerçek çağrılarla gösterir.
3. Sağ paneli açık tutun: her işlemde **blok haritası** ve **inode tablosu** anlık değişir.

---

## Mimari

```
simfs/
├─ src/lib/fs/            ← ÇEKİRDEK (saf TypeScript, React'ten bağımsız)
│   ├─ types.ts               tip tanımları, inode yapısı, adım modeli
│   ├─ layout.ts              disk yerleşimi (superblock, journal, bitmap, inode tablosu, veri)
│   ├─ bitmap.ts              bit haritası işlemleri (first-fit, bitişik dizi arama)
│   ├─ inode.ts               inode oluşturma, mod (rwx/oktal/sembolik) yardımcıları
│   ├─ dirent.ts              dizin girdilerinin ikili biçimi
│   ├─ path.ts                yol normalleştirme ve ad doğrulama
│   ├─ permissions.ts         UNIX izin algoritması + gerekçeli karar
│   ├─ filesystem.ts          sistem çağrıları (generator'lar)
│   ├─ fsck.ts                tutarlılık denetimi ve defrag
│   ├─ kernel.ts              çalıştırıcı: anında / adım adım (Stepper), mount + kurtarma
│   ├─ shell.ts               kabuk yorumlayıcısı (GUI ile aynı çekirdek)
│   └─ filesystem.test.ts     52 birim testi
├─ src/lib/auth/          ← PBKDF2 parola, kullanıcı/grup veritabanı
├─ src/lib/persist.ts     ← IndexedDB kalıcılık, snapshot, JSON dışa/içe aktarma
├─ src/store/             ← Zustand mağazaları (sim + ui)
└─ src/components/        ← shadcn/ui tabanlı arayüz
```

**Temel kural:** Arayüz diski asla doğrudan değiştirmez. Her değişiklik `exec()` üzerinden bir
çekirdek generator'ı çalıştırılarak olur. Terminal ve grafik arayüz **aynı** kodu çağırır.

### Neden generator?

Her sistem çağrısı bir `Generator` olduğu için aynı kod iki modda çalışabilir:

- **Anında mod** — generator sonuna kadar tüketilir, tüm adımlar günlüğe yazılır.
- **Adım adım mod** — her ⏭ tıklamasında `gen.next()` çağrılır ve **yalnızca bir çekirdek adımı**
  uygulanır. Ekrandaki animasyon önceden kaydedilmiş değil, çekirdeğin gerçek ilerlemesidir.

---

## Disk yerleşimi

Varsayılan: **2048 blok × 512 bayt = 1 MB**, 192 inode (Ayarlar'dan değiştirilebilir).

```
Blok 0        Superblock            sihirli sayı, sayaçlar, "temiz" biti, strateji
Blok 1        Journal superblock
Blok 2–17     Journal alanı         write-ahead log (dairesel tampon)
Blok 18       Inode bitmap          bit başına bir inode
Blok 19       Blok bitmap           bit başına bir blok
Blok 20–115   Inode tablosu         192 inode × 256 bayt
Blok 116–2047 Veri blokları         dosya içerikleri + dizin girdileri + dolaylı bloklar
```

### Inode

| Alan | Açıklama |
|---|---|
| `type` | file / dir / symlink |
| `mode` | 12 bit: setuid, setgid, sticky + rwx(sahip) rwx(grup) rwx(diğer) |
| `uid`, `gid` | sahiplik |
| `size`, `blocks` | mantıksal boyut / kullanılan blok sayısı |
| `nlink` | hard link sayacı — **0 olunca** inode ve bloklar serbest kalır |
| `atime`, `mtime`, `ctime`, `crtime` | zaman damgaları |
| `direct[12]` | doğrudan blok işaretçileri |
| `singleIndirect`, `doubleIndirect` | dolaylı blok işaretçileri (128 ve 128×128 adres) |

**Dizin de bir dosyadır:** içeriği `(ino:u32, tip:u8, adUzunluğu:u8, ad:UTF-8)` kayıtlarından oluşur
ve veri bloklarında saklanır. Blok haritasında bir dizin bloğuna tıklayıp ham baytlarını
hex olarak görebilirsiniz.

---

## Uygulanan sistem çağrıları

`mkfs` · `mkdir` · `mkdir -p` · `create` · `write` · `read` · `truncate` · `unlink` · `rmdir` ·
`rm -r` · `link` (hard) · `symlink` · `rename/move` · `copy` · `chmod` · `chown` · `chgrp` ·
`stat` · `listdir` · `df` · `du` · `fsck` · `defrag` · `mount` (kurtarmalı)

Hatalar gerçek errno adlarıyla döner ve **hangi kontrolde takıldığı** açıklanır:
`ENOENT` `EACCES` `EEXIST` `ENOTDIR` `EISDIR` `ENOTEMPTY` `ENOSPC` `EDQUOT` `EMLINK` `ELOOP`
`ENAMETOOLONG` `EPERM` `EINVAL` `ENFILE` `EBUSY`

---

## İzin modeli

Erişim kararı sırayla: **root (uid 0)** → **sahip** → **grup** → **diğer**.
Eşleşen sınıfın bitleri yetmiyorsa alt sınıflara *bakılmaz* — öğrencilerin en sık şaşırdığı
davranış bilinçli olarak doğru uygulanmıştır.

Dizinlerde bitlerin anlamı farklıdır:

| Bit | Dosyada | Dizinde |
|---|---|---|
| `r` | içeriği oku | **listele** (`ls`) |
| `w` | içeriği değiştir | içinde **oluştur/sil** |
| `x` | çalıştır | **içinden geç** (`cd`, yol çözümleme) |

Ayrıca: **umask** (kullanıcı başına), **sticky bit** (`/tmp` üzerinde gösterilir),
**setgid dizin** (grup mirası), **setuid**, ve kullanıcı başına **disk kotası** (`EDQUOT`).

Erişim reddedildiğinde işlem günlüğü hangi sınıfın seçildiğini, hangi bitlerin bulunduğunu ve
neyin eksik olduğunu cümleyle yazar.

---

## Journaling ve çökme kurtarma

Her değiştirici işlem: `TX_BEGIN` → değişecek blok/inode'ların **eski görüntüleri** → `TX_COMMIT`
→ `CHECKPOINT`. İşlem başlarken superblock'un "temiz" biti 0 yapılır, checkpoint'te 1'e döner.

Üst bardaki **⚡ Çökme** menüsünden dört farklı noktada kesinti simüle edilebilir:

| Aşama | Sonuç |
|---|---|
| Inode tahsisinden sonra | Dizin girdisi yazılmadı → **yetim inode** |
| Blok tahsisinden sonra | Meta veri yarım → **kayıp blok** |
| COMMIT'ten önce | Journal açıksa **tam geri alma (undo)** |
| COMMIT'ten sonra | İşlem kalıcıdır, replay ileri sarar |

**Karşılaştırma:** Ayarlar'dan journaling'i kapatıp aynı çökmeyi yapın, sonra `fsck` çalıştırın.
Yetim inode, bozuk `nlink` ve kayıp blok bulguları listelenir; `fsck --repair` onarır.
Journaling açıkken aynı senaryo hiç hasar bırakmaz — "journaling neden var?" sorusunun canlı cevabı.

---

## Disk tahsis stratejileri

Ayarlar'dan seçilir, yeni yazılan dosyalara uygulanır ve blok haritasında karşılaştırılabilir.

| Strateji | Davranış | Gözlemlenecek |
|---|---|---|
| **İndeksli** (varsayılan, ext2) | 12 doğrudan + tek/çift dolaylı işaretçi | 6 KB'ı aşınca dolaylı blok belirir |
| **Bitişik** | Tek ardışık aralık | Yer varken bile `ENOSPC` → **dış parçalanma** |
| **Bağlı** | Her bloğun son 4 baytı sonraki bloğu gösterir | Yararlı yük 508 B'a düşer, rastgele erişim O(n) |

**Defrag** tüm dosyaları diskin başından itibaren bitişik yeniden yerleştirir; parçalanma yüzdesi
ve en büyük bitişik boş alan canlı güncellenir.

---

## Kullanıcı girişi ve yetkilendirme

- **Kayıt:** UNIX kullanıcı adı kuralı (`^[a-z_][a-z0-9_-]{2,15}$`), parola gücü göstergesi,
  otomatik uid/gid ataması, kendi adında birincil grup (Debian geleneği), `/home/<ad>` dizininin
  gerçekten oluşturulması, varsayılan `umask 022` ve 512 bloklık kota.
- **Parola güvenliği:** PBKDF2-SHA256, 100.000 tur, 16 baytlık rastgele tuz, sabit zamanlı
  karşılaştırma. Düz metin parola hiçbir yerde saklanmaz.
- **Giriş:** 5 hatalı denemeden sonra 60 saniye hesap kilidi; "beni hatırla" ile 30 günlük oturum.
- **su / sudo:** root, parolasız kullanıcı değiştirebilir; herkes `sudo` anahtarıyla geçici root
  yetkisi alabilir ve **her kullanım denetim (audit) günlüğüne** yazılır.
- **Root paneli (Yönetim sekmesi):** kullanıcı listesi, kota ve umask düzenleme, grup üyelikleri,
  hesap kilitleme/devre dışı bırakma, kullanıcı silme, denetim günlüğü.
  Root olmayan kullanıcı panele erişmeye çalışırsa `EACCES` ile karşılaşır.
- **Misafir modu:** uid 65534, hesap gerekmez — izin reddi davranışını denemek için idealdir
  (`/tmp` sticky olduğu için orada yazabilir, başka yerde yazamaz).

---

## Arayüz

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Üst bar: kullanıcı(uid/gid) · sudo · disk doluluk · ⚡Çökme · 🔧Bakım ·     │
│          ✨Rehberli tur · ⚙Ayarlar · 🌙Tema                                 │
├──────────────┬───────────────────────────────┬─────────────────────────────┤
│ Dosya ağacı  │ Gezgin / Editör / Terminal /  │ İzleme paneli:              │
│ (sürükle-    │ Yönetim / Karşılaştırma       │ Günlük · Bloklar · Inode ·  │
│  bırak)      │                               │ Journal · İstatistik        │
├──────────────┴───────────────────────────────┴─────────────────────────────┤
│ Adım oynatıcı: Anında ⟷ Adım adım · ▶ ⏸ ⏭ ⏩ · hız 0.5×–4×                 │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Sürükle-bırak:** Dosya/klasörü başka bir klasöre bırakınca `rename` çağrılır; izin kontrolü
  gerçekten çalışır, dizinin kendi altına taşınması `EINVAL` ile reddedilir.
- **Dosyaya tıklayınca editör açılır.** `Ctrl+S` ile kaydedince eski bloklar serbest bırakılır,
  yenileri tahsis edilir ve blok haritasında yanıp söner. Alt bar kaç blok gerekeceğini,
  iç parçalanma kaybını ve dolaylı bloğun devreye girip girmeyeceğini önceden gösterir.
- **Blok haritası:** 2048 hücre, rol renkleriyle. Bir bloğa tıklayınca hangi inode'a ait olduğu,
  kaçıncı mantıksal blok olduğu ve **ham baytların hex dökümü** görünür.
- **Inode tablosu:** canlı; bir satıra tıklayınca o inode'un blokları haritada vurgulanır,
  doğrudan/dolaylı işaretçiler ve inode'un diskteki 256 baytlık ham gösterimi listelenir.
- **Terminal:** GUI ile aynı çekirdek. Sekme tamamlama, ↑/↓ geçmiş, renkli çıktı.

### Klavye kısayolları

| Kısayol | İşlem |
|---|---|
| `Ctrl+N` | Yeni dosya |
| `Ctrl+Shift+N` | Yeni klasör |
| `F2` | Yeniden adlandır |
| `Delete` | Sil |
| `Ctrl+S` | Editörde kaydet |
| `` Ctrl+` `` | Terminali aç/kapat |
| `Ctrl+L` | Terminali temizle |

---

## Terminal komutları

```
ls [-l] [-a]   cd   pwd   mkdir [-p]   touch   cat   echo … [> >>]   rm [-r] [-f]
rmdir   cp   mv   chmod (755 | u+x,go-w)   chown   chgrp   ln [-s]   stat
df   du   find   tree   blocks   whoami   id   groups   umask   quota
su   sudo   policy   journal [on|off|show]   crash   fsck [--repair]   defrag
history   clear   help
```

---

## Demo senaryosu (sunum için 5 dakika)

1. `mkdir /home/zeynep/dersler` — sağ panelde 16 adımı okuyun (yol çözümleme → izin → inode → blok
   → `.`/`..` → ebeveyn girdisi → journal commit).
2. Yeni bir dosya oluşturup editörde uzun bir metin yazın (7 KB) → **tek dolaylı blok** devreye girer.
3. Dosyaya sağ tık → İzinler → tüm bitleri kaldırın → dosyayı açmayı deneyin → **EACCES**,
   günlükte hangi sınıfın seçildiği yazılı.
4. Sağ tık → **Hard link** oluşturun → inode tablosunda `nlink=2`. İlk adı silin → veri durur.
5. Ayarlar → journaling **kapalı** → ⚡ Çökme (inode tahsisinden sonra) → bir klasör oluşturmayı
   deneyin → 🔧 **fsck** → yetim inode bulunur → `fsck --repair` onarır.
6. Ayarlar → strateji **Bitişik** → birkaç dosya yazıp silin → `ENOSPC` (dış parçalanma) →
   🧹 **Defrag** ile parçalanma yüzdesinin düştüğünü izleyin.
7. **Yönetim** sekmesinde kotayı 8 bloğa düşürün → büyük dosya yazmayı deneyin → **EDQUOT**.

---

## Testler

```bash
npm test
```

52 birim testi çekirdeği arayüzden bağımsız doğrular: inode tahsisi, `nlink` semantiği,
hard link davranışı, izin matrisi (sahip/grup/diğer/root/sudo), sticky bit, setgid mirası,
umask, `ENOSPC`/`EDQUOT`, dolaylı blok eşiği, bağlı/bitişik tahsis, sembolik bağ ve `ELOOP`,
taşımada `..` düzeltmesi, journal geri alma, fsck'in yetim inode bulup onarması, defrag sonrası
veri bütünlüğü ve `Stepper`'ın adım adım ilerlemesi.

---

## Bilinen sınırlar

- Kısmi (offset'li) yazma yoktur; editör dosyayı bütün olarak yeniden yazar — bu yüzden her kayıt
  eski blokları serbest bırakıp yenilerini tahsis eder. Bu, blok tahsisini görselleştirmek için
  bilinçli bir tercihtir.
- `cp -r` (özyinelemeli kopyalama) uygulanmamıştır; `rm -r` uygulanmıştır.
- Inode'un disk üzerindeki 256 baytlık gösterimi görüntüleme amaçlı türetilir; çekirdeğin
  doğruluk kaynağı bellekteki inode nesnesidir.
- İzleme paneli 1024 piksel ve üzeri ekranlarda görünür.

---

## Teknolojiler

Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS 4 · shadcn/ui (Base UI) ·
Zustand · dnd-kit · Recharts · sonner · idb · Vitest
