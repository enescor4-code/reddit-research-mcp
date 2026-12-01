# Claude için Reddit Araştırma

**Claude'a Reddit'i salt okunur olarak açan bir MCP sunucusu ve onunla birlikte çalışan bir araştırma skill'i. API anahtarı gerekmez.**

Claude Reddit'i kendi başına okuyamıyor. Reddit giriş yapılmamış otomatik istekleri engelliyor ve 2025 sonundan beri yeni API uygulamalarını çok nadiren onaylıyor; çoğu kişi uygulama açmaya çalışınca "Max clients have been reached" hatası alıyor. Bu proje Reddit'i kazımadan bu sorunu çözüyor: veriyi, yeni gönderi ve yorumları birkaç dakika içinde kaydeden ücretsiz **[Arctic Shift](https://github.com/ArthurHeitmann/arctic_shift)** Reddit arşivinden okuyor. Reddit API anahtarın varsa onun yerine **resmi API**'yi kullanıyor.

Skill ise Claude'a araştırmayı nasıl yapacağını anlatır: hangi toplulukları seçeceğini, hangi başlıkları okuyacağını ve kaynaklı bir raporu nasıl yazacağını.

[English README](README.md)

> ### ⬇️ İndir ve kur
> - **Claude Desktop, Chat sekmesi:** **[reddit-research.mcpb](https://github.com/enescor4-code/reddit-research-mcp/raw/main/dist/reddit-research.mcpb)** dosyasını indir, bir Chat sohbetine (ya da **Ayarlar → Extensions** ekranına) sürükle ve **Install** düğmesine bas. Sonra **[reddit-research-skill.zip](https://github.com/enescor4-code/reddit-research-mcp/raw/main/dist/reddit-research-skill.zip)** dosyasını indirip **Ayarlar → Yetenekler → Skills** bölümüne yükle.
> - **Claude Code, Cursor ve diğer yapay zekâ araçları:** yapay zekâna şunu yaz: *"Bu MCP sunucusunu benim için kur: https://github.com/enescor4-code/reddit-research-mcp"*. Ya da `npx -y github:enescor4-code/reddit-research-mcp install` komutunu çalıştır.
>
> API anahtarı ya da Reddit hesabı gerekmez. Node.js 18+ sadece ikinci yol için gerekir.

- **5 araç:** gönderi arama, subreddit akışı, yorumlarıyla tam başlık, subreddit bulma, subreddit bilgisi ve kuralları
- **1 skill:** `reddit-research`; içerik fikri, fikir doğrulama, marka algısı ve kitle dili için hazır akışlar içerir
- **Kurulduğu gibi çalışır:** Reddit hesabı ya da API anahtarı gerekmez
- **Bağımlılık yok:** sadece Node.js 18+ gerekir, `npm install` yok
- **Salt okunur:** paylaşım yapmaz, oy vermez, mesaj atmaz
- **Tek komutla kurulum:** Claude Code, Claude Desktop, Cursor, Windsurf, VS Code, Gemini CLI ve Codex için. İstersen linki yapay zekâna vermen yeterli, o kurar.

## Kurulum

### En kolayı: yapay zekâna kurdur

**Claude Code**'a, ya da komut çalıştırabilen başka bir yapay zekâ ajanına (Cursor, Windsurf, Codex, Gemini CLI…) şunu yapıştır:

> Bu MCP sunucusunu benim için kur: https://github.com/enescor4-code/reddit-research-mcp

Ajan [`llms-install.md`](llms-install.md) dosyasındaki adımları izler, tek bir komut çalıştırır ve her şeyi kurar. API anahtarı ya da hesap gerekmez.

### Tek komutla

```bash
npx -y github:enescor4-code/reddit-research-mcp install
```

Komut bilgisayardaki yapay zekâ uygulamalarını bulur ve hepsini ayarlar:

| Uygulama | Ne kurulur |
|---|---|
| **Claude Code** | MCP sunucusu **ve** skill, eklenti olarak (`claude` komutu yoksa, örneğin sadece masaüstü uygulaması kuruluysa, aynı ayarları doğrudan Claude Code'un ayar dosyalarına yazar) |
| **Claude Desktop** (sohbet) | MCP sunucusu; skill ayrıca **Ayarlar → Yetenekler → Skills** bölümüne yüklenmeye hazır bir zip dosyası olarak oluşturulur |
| **Cursor, Windsurf, VS Code, Gemini CLI, Codex CLI** | MCP sunucusu |

Tek gereken [Node.js 18+](https://nodejs.org). Komut, değiştirdiği her ayar dosyasının yedeğini alır. Kurulumdan sonra yapay zekâ uygulamanı yeniden başlat.

Kaldırmak için: `npx -y github:enescor4-code/reddit-research-mcp uninstall`

**Claude Desktop için tek tıkla kurulum:** [`reddit-research.mcpb`](https://github.com/enescor4-code/reddit-research-mcp/raw/main/dist/reddit-research.mcpb) dosyasını indir ve çift tıkla.

### Çalıştığını kontrol et

```bash
node ~/.reddit-research-mcp/server/index.mjs --check
```

Her şey doğruysa çıktının sonunda `CHECK OK` yazar.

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
