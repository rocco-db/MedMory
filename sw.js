const CACHE_NAME = 'medmory-v1';
const urlsToCache = [
  './',
  './index.html',
  './manifest.json'
];

// Installazione
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(urlsToCache))
  );
  self.skipWaiting();
});

// Attivazione
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// Fetch
self.addEventListener('fetch', event => {
  event.respondWith(
    fetch(event.request)
      .then(response => {
        const responseClone = response.clone();
        caches.open(CACHE_NAME).then(cache => {
          cache.put(event.request, responseClone);
        });
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

// 🔥 FUNZIONE: Apri database IndexedDB
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('MedMoryDB', 1);
    
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('utenti')) {
        db.createObjectStore('utenti', { keyPath: 'id' });
      }
    };
  });
}

// 🔥 FUNZIONE: Leggi utenti da IndexedDB
async function getUtentiFromDB() {
  try {
    const db = await openDatabase();
    const transaction = db.transaction(['utenti'], 'readonly');
    const store = transaction.objectStore('utenti');
    
    return new Promise((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.error('❌ Errore lettura DB:', error);
    return [];
  }
}

// 🔥 FUNZIONE: Controlla farmaci e invia notifiche
async function checkMedicationsAndNotify() {
  try {
    console.log('🔔 Service Worker: controllo notifiche...');
    
    // Leggi utenti da IndexedDB
    const utenti = await getUtentiFromDB();
    
    if (!utenti || utenti.length === 0) {
      console.log('⚠️ Nessun utente trovato in IndexedDB');
      return;
    }
    
    console.log(`👥 Trovati ${utenti.length} utenti`);
    
    const ora = new Date();
    const oraCorrente = `${String(ora.getHours()).padStart(2, '0')}:${String(ora.getMinutes()).padStart(2, '0')}`;
    const dataOggi = ora.toISOString().split('T')[0];
    
    // Per ogni utente
    for (const utente of utenti) {
      if (!utente.terapie || utente.terapie.length === 0) continue;
      
      // Per ogni terapia
      for (const terapia of utente.terapie) {
        if (!terapia.orari || terapia.orari.length === 0) continue;
        
        // 1️⃣ NOTIFICHE FARMACI
        for (const orario of terapia.orari) {
          const [oreOrario, minutiOrario] = orario.split(':').map(Number);
          const [oreCorrente, minutiCorrente] = oraCorrente.split(':').map(Number);
          
          const minutiOrarioTotali = oreOrario * 60 + minutiOrario;
          const minutiCorrente = oreCorrente * 60 + minutiCorrente;
          const differenzaMinuti = minutiOrarioTotali - minutiCorrente;
          
          const preavviso = terapia.preavviso || 5;
          
          // Verifica se già preso
          const chiave = `${dataOggi}_${orario}`;
          const giaPreso = terapia.ultimeAssunzioni && terapia.ultimeAssunzioni[chiave];
          
          if (giaPreso) continue;
          
          // NOTIFICA: Orario imminente (entro preavviso)
          if (differenzaMinuti >= 0 && differenzaMinuti <= preavviso) {
            await self.registration.showNotification(
              `💊 ${terapia.nome} - Ora di assumere`,
              {
                body: `${utente.nome}: Prendi ${terapia.dosaggio} ${terapia.unitaMisura} alle ${orario}`,
                icon: './icon-192.png',
                badge: './icon-192.png',
                vibrate: [200, 100, 200, 100, 200],
                tag: `farmaco-${utente.id}-${terapia.id}-${orario}`,
                requireInteraction: true,
                data: {
                  tipo: 'farmaco',
                  utenteId: utente.id,
                  terapiaId: terapia.id,
                  orario: orario
                },
                actions: [
                  { action: 'preso', title: '✓ Preso' },
                  { action: 'posticipa', title: '⏰ Posticipa 10min' }
                ]
              }
            );
          }
          
          // NOTIFICA: Farmaco saltato (oltre 30 minuti dopo orario)
          if (differenzaMinuti < -30) {
            await self.registration.showNotification(
              `⚠️ ${terapia.nome} - Assunzione saltata`,
              {
                body: `${utente.nome}: Non hai ancora assunto il farmaco delle ${orario}`,
                icon: './icon-192.png',
                badge: './icon-192.png',
                vibrate: [300, 200, 300],
                tag: `saltato-${utente.id}-${terapia.id}-${orario}`,
                requireInteraction: true,
                data: {
                  tipo: 'saltato',
                  utenteId: utente.id,
                  terapiaId: terapia.id,
                  orario: orario
                }
              }
            );
          }
        }
        
        // 2️⃣ NOTIFICHE SCORTE BASSE
        if (terapia.giorniCopertura !== undefined && terapia.giorniCopertura <= 7) {
          await self.registration.showNotification(
            `📦 ${terapia.nome} - Scorte in esaurimento`,
            {
              body: `${utente.nome}: Restano solo ${terapia.giorniCopertura} giorni di copertura`,
              icon: './icon-192.png',
              badge: './icon-192.png',
              vibrate: [200, 100, 200],
              tag: `scorte-${utente.id}-${terapia.id}`,
              requireInteraction: false,
              data: {
                tipo: 'scorte',
                utenteId: utente.id,
                terapiaId: terapia.id
              }
            }
          );
        }
      }
      
      // 3️⃣ NOTIFICHE VISITE IMMINENTI
      if (utente.visite && utente.visite.length > 0) {
        for (const visita of utente.visite) {
          const dataVisita = new Date(visita.data);
          const differenzaGiorni = Math.ceil((dataVisita - ora) / (1000 * 60 * 60 * 24));
          
          // Notifica se la visita è tra 1-7 giorni
          if (differenzaGiorni >= 1 && differenzaGiorni <= 7) {
            await self.registration.showNotification(
              `🏥 Visita imminente - ${visita.tipo}`,
              {
                body: `${utente.nome}: ${visita.tipo} il ${dataVisita.toLocaleDateString('it-IT')} alle ${visita.ora || 'orario da confermare'}`,
                icon: './icon-192.png',
                badge: './icon-192.png',
                vibrate: [200, 100, 200],
                tag: `visita-${utente.id}-${visita.id}`,
                requireInteraction: false,
                data: {
                  tipo: 'visita',
                  utenteId: utente.id,
                  visitaId: visita.id
                }
              }
            );
          }
        }
      }
    }
    
    console.log('✅ Controllo notifiche completato');
  } catch (error) {
    console.error('❌ Errore controllo notifiche background:', error);
  }
}

// ✅ BACKGROUND SYNC MIGLIORATO
self.addEventListener('periodicsync', event => {
  console.log('🔄 Background Sync attivato:', event.tag);
  
  if (event.tag === 'check-medications') {
    event.waitUntil(checkMedicationsAndNotify());
  }
});

// ✅ SYNC UNICO (fallback per browser che non supportano periodicsync)
self.addEventListener('sync', event => {
  if (event.tag === 'check-medications-once') {
    event.waitUntil(checkMedicationsAndNotify());
  }
});

// Push notification (per future integrazioni server)
self.addEventListener('push', event => {
  const data = event.data ? event.data.json() : {};
  const options = {
    body: data.body || 'Hai notifiche in sospeso',
    icon: './icon-192.png',
    badge: './icon-192.png',
    vibrate: [200, 100, 200],
    data: data,
    requireInteraction: true,
    actions: [
      { action: 'open', title: 'Apri' },
      { action: 'close', title: 'Chiudi' }
    ]
  };
  
  event.waitUntil(
    self.registration.showNotification(data.title || 'MedMory', options)
  );
});

// Click notifica
self.addEventListener('notificationclick', event => {
  event.notification.close();
  
  if (event.action === 'open' || !event.action) {
    event.waitUntil(
      clients.openWindow('./')
    );
  }
});

// 🔥 Mantieni Service Worker attivo più a lungo
self.addEventListener('message', event => {
  if (event.data.type === 'KEEP_ALIVE') {
    // Ping per mantenere attivo
    event.ports[0].postMessage({ type: 'PONG' });
  }
  
  // 🔥 NUOVO: Avvio timer periodico da messaggio dell'app
  if (event.data.type === 'START_PERIODIC_CHECK') {
    console.log('🔄 Avvio controllo periodico manuale...');
    
    // Primo controllo immediato
    checkMedicationsAndNotify();
    
    // Poi ogni 5 minuti
    setInterval(() => {
      console.log('⏰ Controllo periodico automatico...');
      checkMedicationsAndNotify();
    }, 5 * 60 * 1000); // 5 minuti
  }
});