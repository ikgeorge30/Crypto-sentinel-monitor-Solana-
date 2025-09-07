const CACHE_NAME = 'solana-monitor-v3';
const CHECK_INTERVAL = 60000; // 1 minute
const SOLANA_API_URL = 'https://api.dexscreener.com/latest/dex/search?q=SOL&rankBy=createdAt&order=desc&limit=50';
const TELEGRAM_API_URL = 'https://api.telegram.org/bot';

let monitoringInterval = null;
let processedTokens = new Set();
let processedMessages = new Set();
let foundCount = 0;

// Install event
self.addEventListener('install', event => {
    self.skipWaiting();
    console.log('Service Worker installed');
});

// Activate event
self.addEventListener('activate', event => {
    event.waitUntil(self.clients.claim());
    console.log('Service Worker activated');
});

// Message event (from main page)
self.addEventListener('message', event => {
    const data = event.data;
    
    switch (data.type) {
        case 'START_MONITORING':
            startMonitoring(data.config);
            break;
            
        case 'STOP_MONITORING':
            stopMonitoring();
            break;
    }
});

async function startMonitoring(config) {
    console.log('Starting background monitoring');
    stopMonitoring();
    
    // Store config
    self.monitoringConfig = config;
    
    // Run immediately
    await runSolanaCheck();
    await checkTelegramChannel();
    
    // Set up intervals
    monitoringInterval = setInterval(async () => {
        await runSolanaCheck();
        await checkTelegramChannel();
    }, CHECK_INTERVAL);
    
    // Notify all clients
    notifyClients({
        type: 'STATUS_UPDATE',
        tokensFound: foundCount
    });
}

function stopMonitoring() {
    if (monitoringInterval) {
        clearInterval(monitoringInterval);
        monitoringInterval = null;
    }
    console.log('Monitoring stopped');
}

// Telegram channel monitoring
async function checkTelegramChannel() {
    if (!self.monitoringConfig) return;
    
    try {
        const channelMessages = await simulateTelegramChannelCheck();
        
        for (const message of channelMessages) {
            if (processedMessages.has(message.id)) continue;
            
            const tokenData = extractTokenFromMessage(message);
            if (tokenData && await isTokenValid(tokenData)) {
                processedMessages.add(message.id);
                processedTokens.add(tokenData.address);
                
                // Send Telegram alert
                await sendTelegramAlertFromChannel(message, tokenData);
                
                foundCount++;
                
                notifyClients({
                    type: 'NEW_TOKEN',
                    symbol: tokenData.symbol,
                    source: 'telegram_channel',
                    message: message.text
                });
                
                notifyClients({
                    type: 'STATUS_UPDATE',
                    tokensFound: foundCount
                });
            }
        }
        
    } catch (error) {
        console.error('Telegram channel check failed:', error);
        notifyClients({
            type: 'ERROR',
            message: 'Channel check failed: ' + error.message
        });
    }
}

// Simulate Telegram channel monitoring
async function simulateTelegramChannelCheck() {
    // In production, replace with actual Telegram API calls
    const mockMessages = [
        {
            id: 'msg_' + Date.now() + 1,
            text: "🚀 New #Solana pair: BONK/USDC - DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 - 100K MC - Raydium",
            timestamp: new Date().toISOString(),
            url: "https://t.me/DSNewPairsSolana/123"
        },
        {
            id: 'msg_' + Date.now() + 2,
            text: "💎 New gem: $SHIB on Solana - 95aD61b0a150d79219bCF64bF3eC76b45B7d7E89 - 500K liquidity - Orca",
            timestamp: new Date().toISOString(),
            url: "https://t.me/DSNewPairsSolana/124"
        },
        {
            id: 'msg_' + Date.now() + 3,
            text: "⚠️ SUSPICIOUS: Fake token - AVOID - 1234567890abcdef - rug pull detected",
            timestamp: new Date().toISOString(),
            url: "https://t.me/DSNewPairsSolana/125"
        }
    ];
    
    return mockMessages;
}

function extractTokenFromMessage(message) {
    const text = message.text;
    
    // Look for Solana contract addresses (32-44 chars, base58)
    const contractAddressMatch = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
    if (!contractAddressMatch) return null;
    
    const contractAddress = contractAddressMatch[0];
    
    // Extract symbol from message
    const symbolMatch = text.match(/\$([A-Z0-9]+)/i) || text.match(/#([A-Z0-9]+)/i);
    const symbol = symbolMatch ? symbolMatch[1] : 'UNKNOWN';
    
    // Extract liquidity/volume info
    const liquidityMatch = text.match(/(\d+[KMB]?)\s*(liquidity|liq|MC|market cap)/i);
    const volumeMatch = text.match(/(\d+[KMB]?)\s*volume/i);
    
    return {
        symbol: symbol.toUpperCase(),
        address: contractAddress,
        estimatedLiquidity: liquidityMatch ? liquidityMatch[1] : null,
        estimatedVolume: volumeMatch ? volumeMatch[1] : null,
        source: 'telegram_channel',
        message: text,
        timestamp: message.timestamp,
        url: message.url
    };
}

async function isTokenValid(tokenData) {
    try {
        // Check for rug keywords
        const rugKeywords = ['rug', 'scam', 'honeypot', 'fake', 'copy', 'steal', 'avoid', 'suspicious', 'warning'];
        if (rugKeywords.some(keyword => tokenData.message.toLowerCase().includes(keyword))) {
            return false;
        }
        
        // Check if already processed
        if (processedTokens.has(tokenData.address)) {
            return false;
        }
        
        // Verify token exists on blockchain
        const tokenInfo = await fetchTokenInfo(tokenData.address);
        if (!tokenInfo) {
            return false;
        }
        
        // Additional safety checks
        const liquidity = tokenInfo.liquidity?.usd || 0;
        if (liquidity < 10000) {
            return false;
        }
        
        return true;
        
    } catch (error) {
        console.error('Token validation failed:', error);
        return false;
    }
}

async function fetchTokenInfo(contractAddress) {
    try {
        const response = await fetch(`https://api.dexscreener.com/latest/dex/tokens/solana/${contractAddress}`);
        const data = await response.json();
        return data.pairs && data.pairs.length > 0 ? data.pairs[0] : null;
    } catch (error) {
        console.error('Token info fetch failed:', error);
        return null;
    }
}

async function sendTelegramAlertFromChannel(message, tokenData) {
    const alertMessage = `
🔍 <b>NEW TELEGRAM CHANNEL FIND</b> 🔍

<b>Source:</b> DSNewPairsSolana
<b>Token:</b> $${tokenData.symbol}
<b>Contract:</b> <code>${tokenData.address}</code>
${tokenData.estimatedLiquidity ? `<b>Est. Liquidity:</b> $${tokenData.estimatedLiquidity}` : ''}

<b>Message:</b>
<pre>${message.text.substring(0, 150)}...</pre>

<b>Links:</b>
🔗 <a href="https://dexscreener.com/solana/${tokenData.address}">DexScreener</a>
📊 <a href="https://www.geckoterminal.com/solana/pools/${tokenData.address}">GeckoTerminal</a>
🔍 <a href="https://rugcheck.xyz/tokens/solana/${tokenData.address}">RugCheck</a>
📢 <a href="${message.url}">Original Message</a>

✅ <i>Filtered from Telegram channel - Passed safety checks</i>
    `.trim();
    
    try {
        const response = await fetch(`${TELEGRAM_API_URL}${self.monitoringConfig.botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: self.monitoringConfig.chatId,
                text: alertMessage,
                parse_mode: 'HTML',
                disable_web_page_preview: false
            })
        });
        
        return response.ok;
    } catch (error) {
        console.error('Telegram alert failed:', error);
        return false;
    }
}

// DexScreener monitoring functions
async function runSolanaCheck() {
    if (!self.monitoringConfig) return;
    
    try {
        const response = await fetch(SOLANA_API_URL);
        const data = await response.json();
        
        const solanaPairs = (data.pairs || [])
            .filter(pair => pair.chainId === 'solana')
            .sort((a, b) => new Date(b.pairCreatedAt || 0) - new Date(a.pairCreatedAt || 0))
            .slice(0, 20);
        
        for (const pair of solanaPairs) {
            const tokenAddress = pair.baseToken?.address;
            if (!tokenAddress || processedTokens.has(tokenAddress)) continue;
            
            if (quickSafetyCheck(pair)) {
                processedTokens.add(tokenAddress);
                foundCount++;
                
                await sendTelegramAlert(pair, self.monitoringConfig);
                
                notifyClients({
                    type: 'NEW_TOKEN',
                    symbol: pair.baseToken.symbol,
                    address: tokenAddress
                });
                
                notifyClients({
                    type: 'STATUS_UPDATE',
                    tokensFound: foundCount
                });
            }
        }
        
    } catch (error) {
        console.error('DexScreener check failed:', error);
        notifyClients({
            type: 'ERROR',
            message: 'DexScreener check failed: ' + error.message
        });
    }
}

function quickSafetyCheck(pair) {
    const liquidity = pair.liquidity?.usd || 0;
    const volume = pair.volume?.h24 || 0;
    const createdAt = pair.pairCreatedAt ? new Date(pair.pairCreatedAt) : null;
    const now = new Date();
    const ageMinutes = createdAt ? (now - createdAt) / (1000 * 60) : 999;
    
    if (liquidity < 25000) return false;
    if (volume === 0) return false;
    if (liquidity / volume > 8) return false;
    if (ageMinutes > 30) return false;
    
    return true;
}

async function sendTelegramAlert(pair, config) {
    const createdAt = pair.pairCreatedAt ? new Date(pair.pairCreatedAt) : new Date();
    const ageMinutes = Math.floor((new Date() - createdAt) / (1000 * 60));
    const ageText = ageMinutes < 1 ? 'Just now' : `${ageMinutes}m ago`;
    
    const message = `
🚀 <b>NEW SOLANA TOKEN</b> 🚀

<b>Token:</b> ${pair.baseToken.symbol} (${pair.baseToken.name})
<b>Price:</b> $${parseFloat(pair.priceUsd).toFixed(8)}
<b>Liquidity:</b> $${(pair.liquidity?.usd || 0).toLocaleString()}
<b>Volume:</b> $${(pair.volume?.h24 || 0).toLocaleString()}
<b>Age:</b> ${ageText}

<b>Contract Address:</b>
<code>${pair.baseToken.address}</code>

<b>Links:</b>
🔗 <a href="https://dexscreener.com/solana/${pair.baseToken.address}">DexScreener Chart</a>
📊 <a href="${pair.url || `https://dexscreener.com/solana/${pair.baseToken.address}`}">Trade Now</a>

✅ <i>Passed safety checks</i>
    `.trim();
    
    try {
        const response = await fetch(`${TELEGRAM_API_URL}${config.botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: config.chatId,
                text: message,
                parse_mode: 'HTML'
            })
        });
        
        return response.ok;
    } catch (error) {
        console.error('Telegram alert failed:', error);
        return false;
    }
}

function notifyClients(message) {
    self.clients.matchAll().then(clients => {
        clients.forEach(client => {
            client.postMessage(message);
        });
    });
}

// Background sync for better reliability
self.addEventListener('periodicsync', event => {
    if (event.tag === 'solana-check') {
        event.waitUntil(Promise.all([runSolanaCheck(), checkTelegramChannel()]));
    }
});