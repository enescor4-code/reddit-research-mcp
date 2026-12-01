# Claude için Reddit Araştırma

**Claude'a Reddit'i salt okunur olarak açan bir MCP sunucusu ve onunla birlikte çalışan bir araştırma skill'i. API anahtarı gerekmez.**

Claude Reddit'i kendi başına okuyamıyor. Reddit giriş yapılmamış otomatik istekleri engelliyor ve 2025 sonundan beri yeni API uygulamalarını çok nadiren onaylıyor; çoğu kişi uygulama açmaya çalışınca "Max clients have been reached" hatası alıyor. Bu proje Reddit'i kazımadan bu sorunu çözüyor: veriyi, yeni gönderi ve yorumları birkaç dakika içinde kaydeden ücretsiz **[Arctic Shift](https://github.com/ArthurHeitmann/arctic_shift)** Reddit arşivinden okuyor. Reddit API anahtarın varsa onun yerine **resmi API**'yi kullanıyor.

Skill ise Claude'a araştırmayı nasıl yapacağını anlatır: hangi toplulukları seçeceğini, hangi başlıkları okuyacağını ve kaynaklı bir raporu nasıl yazacağını.

[English README](README.md)

- **5 araç:** gönderi arama, subreddit akışı, yorumlarıyla tam başlık, subreddit bulma, subreddit bilgisi ve kuralları
- **1 skill:** `reddit-research`; içerik fikri, fikir doğrulama, marka algısı ve kitle dili için hazır akışlar içerir
- **Kurulduğu gibi çalışır:** Reddit hesabı ya da API anahtarı gerekmez
- **Bağımlılık yok:** sadece Node.js 18+ gerekir, `npm install` yok
- **Salt okunur:** paylaşım yapmaz, oy vermez, mesaj atmaz

## 1. Kurulum

### Claude Code (önerilen: MCP ve skill birlikte kurulur)

```
/plugin marketplace add enescor4-code/reddit-research-mcp
/plugin install reddit-research@reddit-research
```

Claude Code'u yeniden başlat. Sonra şunu dene: *"r/NewTubers'ta bu ay insanlar en çok neyle uğraşıyor?"*

### Claude Desktop

1. Proje klasöründe şu komutu çalıştırarak `reddit-research.mcpb` dosyasını oluştur:
   ```bash
   npx @anthropic-ai/mcpb pack
   ```
2. Dosyaya çift tıkla, ya da **Ayarlar → Uzantılar** ekranına sürükle. Reddit anahtarı alanlarını boş bırakabilirsin.
3. Skill'i eklemek için `skills/reddit-research` klasörünü zip'le ve **Ayarlar → Yetenekler → Skills** bölümünden yükle.

### Diğer MCP istemcileri

Gereken JSON ayarı için [İngilizce README](README.md#other-mcp-clients-cursor-windsurf-vs-code-)'ye bak.

## 2. Çalıştığını kontrol et

```bash
node server/index.mjs --check
```

Komut kullanılan veri kaynağını, r/AskReddit'in en yeni 3 gönderisini ve `CHECK OK` yazısını gösterir.

## Anahtarsız mod ile Reddit API modu farkı

| | Anahtarsız (varsayılan) | Reddit API |
|---|---|---|
| Kaynak | Arctic Shift arşivi | Resmi Reddit API |
| Güncellik | Yeni gönderiler dakikalar içinde gelir; beğeni sayıları ~36 saat sonra kesinleşir | Canlı |
| "En popüler" sıralaması | Sunucu, taradığı gönderiler üzerinden hesaplar (çağrı başına en fazla 1.000 gönderi); her sonuç hangi tarih aralığını kapsadığını yazar | Reddit'in kendi sıralaması |
| Arama | Bir subreddit içinde | Tüm Reddit'te veya bir subreddit içinde |
| Subreddit bulma | Ada göre (ön ek eşleşmesi) | Konuya göre |

Reddit API anahtarın varsa `~/.reddit-mcp.json` dosyasına yaz; sunucu otomatik olarak resmi API'ye geçer. Ayrıntılar İngilizce README'de.

## Örnek kullanımlar

- *"Bütçe seyahati kanalım için Reddit'ten video fikirleri bul; başlıkları insanların kendi kelimeleriyle yaz."*
- *"Vardiyalı çalışanlar için yemek planlama uygulamasına talep var mı? Reddit'e bak."*
- *"Bu başlığı özetle: https://www.reddit.com/r/…"*

## Sorumlu kullanım

- Araç bilerek salt okunur yapıldı; lütfen spam ya da oy botuna çevirme.
- Arctic Shift gönüllülerin işlettiği ücretsiz bir servis; ölçülü kullan.
- Toplulukların ne dediğini incele; tek tek kullanıcıların profilini çıkarma.

## Lisans

[MIT](LICENSE). Reddit, Inc., Arctic Shift veya Anthropic ile bağlantılı değildir.
