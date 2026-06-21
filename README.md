⚡ Donanım Terminali


Oyuncu Profili ve Donanım Eşleştirme Sistemi — Steam verilerine dayalı, sürdürülebilir bir Karar Destek Sistemi.
📖 Proje Hakkında

Donanım Terminali, bilgisayar oyuncularının Steam oyun geçmişini analiz ederek ihtiyaçlarına en uygun donanım konfigürasyonunu öneren, web tabanlı bir Karar Destek Sistemi (KDS)'dir.

Kullanıcıların %30'u ihtiyaçlarından fazla güçlü (overkill) donanım satın alarak ekonomik isrfa neden olmakta; %35'i ise eski donanım parçalarını evlerinde atıl bırakarak e-atık krizine katkıda bulunmaktadır. Bu sistem her iki sorunu da hedeflemektedir.

🎯 Ne Yapar?


Kullanıcının Steam64 ID'sini alır
Steam API üzerinden oyun kütüphanesini çeker
Oyunları FPS / AAA / Indie / Diğer olarak sınıflandırır
Ağırlıklı puanlama ile İhtiyaç Skoru hesaplar
6 kademe arasından en uygun sistemi önerir — NVIDIA ve AMD ayrı ayrı
Sürdürülebilirlik Skoru ve Oyun Bağımlılığı Risk Uyarısı üretir

🚀 Kurulum

Gereksinimler


Node.js v18 veya üzeri
Ücretsiz Steam API anahtarı → steamcommunity.com/dev/apikey


1. Repoyu Klonla

bashgit clone https://github.com/kullanici-adin/donanim-terminali.git
cd donanim-terminali

2. Bağımlılıkları Yükle

bashnpm install

3. Ortam Değişkenlerini Ayarla

Proje kök dizininde .env dosyası oluştur:

envSTEAM_API_KEY=buraya_steam_api_anahtarini_yaz

4. Uygulamayı Başlat

bashnode server.js

5. Tarayıcıda Aç

http://localhost:3000
