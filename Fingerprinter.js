// Configuration
const WEBHOOK_URL = "INSERT WEBHOOK HERE";
const LOCATION_API = "https://ipapi.co/json/";
const SECONDARY_LOCATION_API = "https://ipinfo.io/json";
const TERTIARY_LOCATION_API = "https://ipapi.co/json";

// Generate unique ID for this visit
function generateVisitId() {
    return 'VISIT-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
}

// Calculate distance between two coordinates
function distance(lat1, lon1, lat2, lon2) {
    const R = 6371; // Earth's radius in kilometers
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
        0.5 - Math.cos(dLat)/2 + 
        Math.cos(lat1 * Math.PI / 180) * 
        Math.cos(lat2 * Math.PI / 180) * 
        (1 - Math.cos(dLon))/2;
    return R * 2 * Math.asin(Math.sqrt(a));
}

// Simple hash function for fingerprints
function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString(16).substring(0, 16); // Return first 16 characters as hex
}

// Get the best fingerprint hash (prioritize WebGL, then canvas)
function getBestHash(webglHash, canvasHash) {
    if (webglHash && webglHash !== "error") {
        return webglHash;
    }
    return canvasHash;
}

// Get likely location and country
function getLikelyLocationWithCountry(locationData) {
    // Try to get city and country from most reliable source
    if (locationData.primary?.city && locationData.primary?.country_name) {
        return `${locationData.primary.city}, ${locationData.primary.country_name}`;
    } else if (locationData.primary?.city && locationData.primary?.country) {
        return `${locationData.primary.city}, ${locationData.primary.country}`;
    } else if (locationData.secondary?.city && locationData.secondary?.country) {
        return `${locationData.secondary.city}, ${locationData.secondary.country}`;
    } else if (locationData.primary?.region_name && locationData.primary?.country_name) {
        return `${locationData.primary.region_name}, ${locationData.primary.country_name}`;
    } else if (locationData.primary?.country_name) {
        return locationData.primary.country_name;
    } else if (locationData.secondary?.country) {
        return locationData.secondary.country;
    } else if (locationData.average) {
        return `Coordinates: ${locationData.average.latitude}, ${locationData.average.longitude}`;
    } else {
        return "Unknown Location";
    }
}

// Get browser assumption based on user agent
function getBrowserAssumption(userAgent) {
    if (userAgent.includes('Chrome') && !userAgent.includes('Edg/')) {
        return 'Google Chrome';
    } else if (userAgent.includes('Edg/')) {
        return 'Microsoft Edge';
    } else if (userAgent.includes('Firefox')) {
        return 'Mozilla Firefox';
    } else if (userAgent.includes('Safari') && !userAgent.includes('Chrome')) {
        return 'Safari';
    } else if (userAgent.includes('OPR/')) {
        return 'Opera';
    } else if (userAgent.includes('Brave')) {
        return 'Brave';
    } else if (userAgent.includes('Chrome') && userAgent.includes('Edg/')) {
        return 'Edge (Chromium)';
    } else {
        return 'Unknown Browser';
    }
}

// Get device assumption based on various factors
function getDeviceAssumption(browser, screen, hardwareConcurrency, memory, touchPoints) {
    // Mobile detection
    if (touchPoints > 2 || browser.includes('Mobile') || browser.includes('iPhone') || 
        browser.includes('iPad') || browser.includes('Android')) {
        return 'Mobile Device';
    }
    
    // High-end gaming/desktop detection
    if (hardwareConcurrency >= 8 && memory >= 8 && screen.width >= 1920) {
        if (browser.includes('Chrome') || browser.includes('Firefox')) {
            return 'High-End Gaming PC';
        }
        return 'High-End Desktop';
    }
    
    // Mid-range laptop/desktop
    if (hardwareConcurrency >= 4 && memory >= 4) {
        if (screen.width >= 1366 && screen.width < 1920) {
            return 'Mid-Range Notebook';
        }
        return 'Mid-Range Desktop';
    }
    
    // Low-end device
    if (hardwareConcurrency < 4 || memory < 4) {
        return 'Low-End Device';
    }
    
    // Default case
    return 'Standard Desktop';
}

// Main function that collects all data and sends to webhook
async function logVisit() {
    try {
        // Generate visit ID (as our unique hash)
        const visitId = generateVisitId();
        
        // Get current URL for title
        const currentUrl = window.location.href || "Unknown URL";
        const urlDomain = window.location.hostname || "Unknown Domain";
        
        // Helper functions to collect data
        
        // Get location data from multiple APIs for accuracy
        async function getLocationData() {
            try {
                const ipResponse = await fetch('https://api.ipify.org?format=json');
                const ipData = await ipResponse.json();
                const ip = ipData.ip;
                
                // Get data from multiple APIs
                const [
                    primaryData,
                    secondaryData,
                    tertiaryData
                ] = await Promise.allSettled([
                    fetch(LOCATION_API).then(res => res.ok ? res.json() : null),
                    fetch(SECONDARY_LOCATION_API).then(res => res.ok ? res.json() : null),
                    fetch(`${TERTIARY_LOCATION_API}/?ip=${ip}`).then(res => res.ok ? res.json() : null)
                ]);
                
                // Process the results
                const location = {
                    ip: ip,
                    primary: primaryData.status === 'fulfilled' ? primaryData.value : null,
                    secondary: secondaryData.status === 'fulfilled' ? secondaryData.value : null,
                    tertiary: tertiaryData.status === 'fulfilled' ? tertiaryData.value : null
                };
                
                // Calculate average position and accuracy if we have multiple sources
                const validSources = [];
                if (location.primary?.latitude && location.primary?.longitude) {
                    validSources.push({
                        lat: location.primary.latitude,
                        lon: location.primary.longitude,
                        accuracy: location.primary.accuracy_radius || 10000, // Default 10km
                        source: 'IPapi'
                    });
                }
                
                if (location.secondary?.loc) {
                    const [lat, lon] = location.secondary.loc.split(',');
                    validSources.push({
                        lat: parseFloat(lat) || 0,
                        lon: parseFloat(lon) || 0,
                        accuracy: 10000, // Default accuracy for ipinfo
                        source: 'IPInfo'
                    });
                }
                
                if (location.tertiary?.latitude && location.tertiary?.longitude) {
                    validSources.push({
                        lat: location.tertiary.latitude,
                        lon: location.tertiary.longitude,
                        accuracy: location.tertiary.accuracy_radius || 10000,
                        source: 'IPapi'
                    });
                }
                
                // Calculate average position
                if (validSources.length > 0) {
                    let totalLat = 0, totalLon = 0;
                    let weightedAccuracy = 0;
                    
                    validSources.forEach(source => {
                        // Weight by inverse of accuracy (lower accuracy = higher weight)
                        const weight = 1 / (source.accuracy / 1000);
                        totalLat += source.lat * weight;
                        totalLon += source.lon * weight;
                        weightedAccuracy += source.accuracy;
                    });
                    
                    const avgLat = totalLat / validSources.reduce((sum, source) => sum + (1 / (source.accuracy / 1000)), 0);
                    const avgLon = totalLon / validSources.reduce((sum, source) => sum + (1 / (source.accuracy / 1000)), 0);
                    const avgAccuracy = weightedAccuracy / validSources.length;
                    
                    location.average = {
                        latitude: avgLat,
                        longitude: avgLon,
                        accuracy: avgAccuracy,
                        sources: validSources.length,
                        distanceBetweenFurthest: validSources.length > 1 ? 
                            Math.max(...validSources.slice(1).map(source => 
                                distance(validSources[0].lat, validSources[0].lon, source.lat, source.lon))) : 0
                    };
                }
                
                return location;
                
            } catch (error) {
                console.error("Location API error:", error);
                return { error: "Failed to retrieve location data" };
            }
        }
        
        // Get screen information
        function getScreenInfo() {
            return {
                width: screen.width,
                height: screen.height,
                colorDepth: screen.colorDepth,
                pixelDepth: screen.pixelDepth
            };
        }
        
        // Get window information
        function getWindowInfo() {
            return {
                innerWidth: window.innerWidth,
                innerHeight: window.innerHeight,
                outerWidth: window.outerWidth,
                outerHeight: window.outerHeight,
                devicePixelRatio: window.devicePixelRatio || 1
            };
        }
        
        // Get browser information
        function getBrowserInfo() {
            return {
                userAgent: navigator.userAgent,
                platform: navigator.platform,
                language: navigator.language,
                languages: navigator.languages,
                cookieEnabled: navigator.cookieEnabled,
                doNotTrack: navigator.doNotTrack,
                webdriver: navigator.webdriver,
                hardwareConcurrency: navigator.hardwareConcurrency,
                deviceMemory: navigator.deviceMemory || 'unknown',
                maxTouchPoints: navigator.maxTouchPoints || 0,
                vendor: navigator.vendor || 'unknown'
            };
        }
        
        // Get timezone information
        function getTimezoneInfo() {
            const now = new Date();
            return {
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown",
                timezoneOffset: now.getTimezoneOffset(),
                locale: navigator.language,
                date: now.toString()
            };
        }
        
        // Get WebGL fingerprint
        function getWebGLInfo() {
            try {
                const canvas = document.createElement('canvas');
                const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
                if (!gl) return { notSupported: true };
                
                const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
                
                const webglData = {
                    vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : 'Unknown',
                    renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : 'Unknown',
                    version: gl.getParameter(gl.VERSION),
                    shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
                    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE)
                };
                
                // Create hash of WebGL data
                const webglString = JSON.stringify(webglData);
                const hash = simpleHash(webglString);
                
                return { ...webglData, hash };
            } catch(e) {
                return { error: "WebGL error", hash: "error" };
            }
        }
        
        // Get canvas fingerprint and hash
        function getCanvasFingerprint() {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = 200;
                canvas.height = 50;
                const ctx = canvas.getContext('2d');
                
                ctx.textBaseline = 'top';
                ctx.font = '14px Arial';
                ctx.fillText('Fingerprinting test', 2, 2);
                ctx.fillText('Fingerprinting test', 4, 20);
                
                const fingerprint = canvas.toDataURL();
                const hash = simpleHash(fingerprint);
                
                return { fingerprint: hash, full: fingerprint };
            } catch(e) {
                return { fingerprint: "Not available", full: "Not available" };
            }
        }
        
        // Get audio fingerprint with hash
        function getAudioFingerprint() {
            try {
                const AudioContext = window.AudioContext || window.webkitAudioContext;
                const audioContext = new AudioContext();
                const oscillator = audioContext.createOscillator();
                const analyser = audioContext.createAnalyser();
                const gainNode = audioContext.createGain();
                
                oscillator.connect(gainNode);
                gainNode.connect(analyser);
                analyser.connect(audioContext.destination);
                
                oscillator.start();
                oscillator.stop(audioContext.currentTime + 0.001);
                
                // Generate a hash based on the audio context capabilities
                const audioHash = simpleHash({
                    sampleRate: audioContext.sampleRate,
                    maxChannelCount: audioContext.maxChannelCount,
                    maxSampleRate: audioContext.maxSampleRate,
                    minSampleRate: audioContext.minSampleRate,
                  }.toString());
                
                return { generated: true, hash: audioHash, full: "Audio fingerprinting attempted" };
            } catch (e) {
                return { generated: false, hash: "not_supported", full: "Audio fingerprinting not supported: " + e.message };
            }
        }
        
        // Get performance metrics
        function getPerformanceInfo() {
            return {
                navigationType: (window.performance || {}).navigation?.type,
                loadTime: (window.performance?.timing) ? 
                    window.performance.timing.loadEventEnd - window.performance.timing.navigationStart : null,
                memory: window.performance?.memory
            };
        }
        
        // Get storage information
        function getStorageInfo() {
            return {
                cookieCount: document.cookie ? 1 : 0, // Simple count
                localStorageCount: localStorage.length,
                sessionStorageCount: sessionStorage.length
            };
        }
        
        // Get font detection
        function getFontFingerprint() {
            try {
                const fonts = ['monospace', 'sans-serif', 'serif'];
                const testString = 'mmmmmmmmmmlli';
                
                const commonFonts = [
                    'Arial', 'Arial Black', 'Arial Narrow', 'Arial Rounded MT Bold',
                    'Calibri', 'Cambria', 'Candara', 'Century Gothic', 'Comic Sans MS',
                    'Consolas', 'Courier New', 'Georgia', 'Garamond', 'Geneva', 'Georgia',
                    'Gill Sans', 'Helvetica', 'Impact', 'Lucida Console', 'Lucida Sans',
                    'Lucida Sans Unicode', 'Microsoft Sans Serif', 'Monaco', 'Palatino',
                    'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
                    'Symbol', 'WebGL', 'Webdings', 'Wingdings', 'sans-serif', 'serif'
                ];
                
                const allFonts = [...fonts, ...commonFonts];
                
                // Create a font test paragraph
                const fontTest = document.createElement('div');
                fontTest.style.position = 'absolute';
                fontTest.style.left = '-9999px';
                fontTest.style.whiteSpace = 'nowrap';
                
                fontTest.style.width = '500px';
                fontTest.innerHTML = 'mmmmmmmmmmlli';
                
                // Test each font
                const fontResults = {};
                allFonts.forEach(font => {
                    const span = document.createElement('span');
                    span.style.fontFamily = font;
                    fontTest.appendChild(span);
                    
                    const width = span.offsetWidth;
                    fontResults[font] = width;
                });
                
                // Calculate hash from font results
                const fontHash = simpleHash(JSON.stringify(fontResults));
                
                document.body.removeChild(fontTest);
                
                return {
                    fontCount: allFonts.length,
                    hash: fontHash,
                    results: fontResults
                };
            } catch(e) {
                return { 
                    error: "Font detection error", 
                    hash: "error",
                    fontCount: 0
                };
            }
        }
        
        // Collect all the data
        const locationData = await getLocationData();
        const canvasFingerprint = getCanvasFingerprint();
        const audioFingerprint = getAudioFingerprint();
        const webglFingerprint = getWebGLInfo();
        const fontFingerprint = getFontFingerprint();
        
        const browserInfo = getBrowserInfo();
        const screenInfo = getScreenInfo();
        
        const visitorData = {
            visitId: visitId,
            timestamp: new Date().toISOString(),
            location: locationData,
            screen: screenInfo,
            window: getWindowInfo(),
            browser: browserInfo,
            timezone: getTimezoneInfo(),
            webgl: webglFingerprint,
            canvas: canvasFingerprint,
            audio: audioFingerprint,
            performance: getPerformanceInfo(),
            storage: getStorageInfo(),
            fonts: fontFingerprint
        };
        
        // Determine likely location for header
        const likelyLocation = getLikelyLocationWithCountry(locationData);
        
        // Get the best hash for unique identification
        const uniqueHash = getBestHash(visitorData.webgl.hash, visitorData.canvas.fingerprint);
        
        // Make browser and device assumptions
        const browserAssumption = getBrowserAssumption(browserInfo.userAgent);
        const deviceAssumption = getDeviceAssumption(
            browserInfo.userAgent, 
            screenInfo, 
            parseInt(browserInfo.hardwareConcurrency || 0), 
            parseFloat(browserInfo.deviceMemory || 0), 
            parseInt(browserInfo.maxTouchPoints || 0)
        );
        
        // Format data for Discord webhook with 10 embeds maximum
        const embeds = [
            {
                title: `New Log: ${urlDomain} from ${likelyLocation}`,
                description: `**URL**: ${currentUrl.substring(0, 150)}${currentUrl.length > 150 ? '...' : ''}\n\n**Unique Hardware Fingerprint**: ${uniqueHash}`,
                color: 0x3498db,
                footer: {
                    text: 'IP Logger Dashboard'
                }
            }
        ];
        
        // Combined location data in one embed
        if (visitorData.location && !visitorData.location.error) {
            embeds.push({
                title: 'Location Details',
                color: 0x2ecc71,
                fields: []
            });
            
            // Primary location
            if (visitorData.location.primary) {
                embeds[1].fields.push(
                    {
                        name: 'Primary (IPapi)',
                        value: `City: ${visitorData.location.primary.city || 'N/A'}\nRegion: ${visitorData.location.primary.region || 'N/A'}\nCountry: ${visitorData.location.primary.country_name || visitorData.location.primary.country || 'N/A'}\nPostal: ${visitorData.location.primary.postal || 'N/A'}`,
                        inline: true
                    },
                    {
                        name: 'Coordinates & Accuracy',
                        value: `Coords: ${visitorData.location.primary.latitude || 'N/A'}, ${visitorData.location.primary.longitude || 'N/A'}\nAccuracy: ${visitorData.location.primary.accuracy_radius ? 
                            `${visitorData.location.primary.accuracy_radius} meters` : 'Unknown'}`,
                        inline: true
                    }
                );
            }
            
            // Secondary location
            if (visitorData.location.secondary) {
                if (embeds[1].fields.length === 0) {
                    embeds[1].fields.push(
                        {
                            name: 'Secondary (IPInfo)',
                            value: `City: ${visitorData.location.secondary.city || 'N/A'}\nRegion: ${visitorData.location.secondary.region || 'N/A'}\nCountry: ${visitorData.location.secondary.country || 'N/A'}\nPostal: ${visitorData.location.secondary.postal || 'N/A'}`,
                            inline: true
                        },
                        {
                            name: 'Coordinates',
                            value: `Coords: ${visitorData.location.secondary.loc || 'N/A'}`,
                            inline: true
                        }
                    );
                } else {
                    embeds[1].fields.push(
                        {
                            name: 'Secondary (IPInfo)',
                            value: `City: ${visitorData.location.secondary.city || 'N/A'}\nCountry: ${visitorData.location.secondary.country || 'N/A'}\nPostal: ${visitorData.location.secondary.postal || 'N/A'}`,
                            inline: true
                        }
                    );
                }
            }
            
            // Average location if calculated
            if (visitorData.location.average) {
                if (embeds[1].fields.length === 0) {
                    embeds[1].fields.push(
                        {
                            name: 'Combined Location',
                            value: `Coords: ${visitorData.location.average.latitude}, ${visitorData.location.average.longitude}\nAccuracy: ${Math.round(visitorData.location.average.accuracy)} meters\nSources: ${visitorData.location.average.sources}`,
                            inline: true
                        }
                    );
                } else {
                    embeds[1].fields.push(
                        {
                            name: 'Combined Data',
                            value: `Accuracy: ${Math.round(visitorData.location.average.accuracy)} meters\nSources: ${visitorData.location.average.sources}${visitorData.location.average.distanceBetweenFurthest ? ` \nMax Distance: ${Math.round(visitorData.location.average.distanceBetweenFurthest)} km` : ''}`,
                            inline: true
                        }
                    );
                }
            }
            
            // Add ISP info if available
            if (visitorData.location.primary?.org) {
                embeds[1].fields.push(
                    {
                        name: 'ISP & ASN',
                        value: `ISP: ${visitorData.location.primary.org || 'N/A'}\nASN: ${visitorData.location.primary.asn || 'N/A'}`,
                        inline: true
                    }
                );
            }
        }
        
        // Device & Browser Info (combined one embed)
        embeds.push({
            title: 'Device & Browser',
            color: 0x34495e,
            fields: [
                {
                    name: 'Device Specs',
                    value: `Screen: ${visitorData.screen.width}×${visitorData.screen.height} (${visitorData.screen.colorDepth} bit)\nMemory: ${visitorData.browser.deviceMemory || 'unknown'}GB\nCores: ${visitorData.browser.hardwareConcurrency || 'unknown'}`,
                    inline: true
                },
                {
                    name: 'Browser Specs',
                    value: `Browser: ${browserAssumption}\nTouch Points: ${visitorData.browser.maxTouchPoints || '0'}\nCookies: ${visitorData.browser.cookieEnabled ? 'Enabled' : 'Disabled'}`,
                    inline: true
                },
                {
                    name: 'Platform',
                    value: `OS: ${visitorData.browser.platform}\nLanguage: ${visitorData.browser.language}\nDNT: ${visitorData.browser.doNotTrack || 'Not set'}`,
                    inline: true
                },
                {
                    name: 'Web Assessment',
                    value: `Assumption: ${deviceAssumption}\nWebDriver: ${visitorData.browser.webdriver ? 'Yes' : 'No'}\nRedirected: ${visitorData.window.innerWidth < visitorData.screen.width ? 'Yes' : 'No'}`,
                    inline: true
                }
            ]
        });
        
        // Fingerprint Data (combined one embed)
        embeds.push({
            title: 'Fingerprints',
            color: 0xe67e22,
            fields: [
                {
                    name: 'WebGL Fingerprint',
                    value: visitorData.webgl.hash !== 'error' ? 
                         `✓ Generated\nHash: ${visitorData.webgl.hash}\nRenderer: ${visitorData.webgl.renderer ? visitorData.webgl.renderer.substring(0, 30) + '...' : 'Unknown'}` : 
                         '✗ Not supported',
                    inline: true
                },
                {
                    name: 'Canvas Fingerprint',
                    value: `✓ Generated\nHash: ${visitorData.canvas.fingerprint}`,
                    inline: true
                },
                {
                    name: 'Audio Fingerprint',
                    value: visitorData.audio.generated ? 
                         `✓ Generated\nHash: ${visitorData.audio.hash}` : 
                         `✗ Not supported\nReason: ${visitorData.audio.hash.substring(0, 60)}`,
                    inline: true
                },
                {
                    name: 'Font Fingerprint',
                    value: `✓ Tested ${visitorData.fonts.fontCount} fonts\nHash: ${visitorData.fonts.hash}`,
                    inline: true
                }
            ]
        });
        
        // Performance & Timezone (combined one embed)
        embeds.push({
            title: 'Performance & Timezone',
            color: 0x1abc9c,
            fields: [
                {
                    name: 'Page Performance',
                    value: `Navigation: ${visitorData.performance.navigationType || 'Unknown'}\nLoad Time: ${visitorData.performance.loadTime ? 
                        `${(visitorData.performance.loadTime / 1000).toFixed(2)}s` : 'Unknown'}`,
                    inline: true
                },
                {
                    name: 'Memory Usage',
                    value: visitorData.performance.memory ? 
                        `Used: ${(visitorData.performance.memory.usedJSHeapSize / 1048576).toFixed(2)} MB\nTotal: ${(visitorData.performance.memory.totalJSHeapSize / 1048576).toFixed(2)} MB` : 
                        'Not available',
                    inline: true
                },
                {
                    name: 'Storage',
                    value: `Cookies: ${visitorData.storage.cookieCount ? 'Yes' : 'No'}\nLocal: ${visitorData.storage.localStorageCount} items\nSession: ${visitorData.storage.sessionStorageCount} items`,
                    inline: true
                },
                {
                    name: 'Timezone',
                    value: `Timezone: ${visitorData.timezone.timezone || 'Unknown'}\nOffset: ${visitorData.timezone.timezoneOffset} min\nLocale: ${visitorData.timezone.locale || 'Unknown'}`,
                    inline: true
                }
            ]
        });
        
        // Additional browser details (one embed)
        embeds.push({
            title: 'Browser Details',
            color: 0x2c3e50,
            fields: [
                {
                    name: 'User Agent',
                    value: visitorData.browser.userAgent.substring(0, 100) + '...',
                    inline: false
                },
                {
                    name: 'Additional Info',
                    value: `Vendor: ${visitorData.browser.vendor || 'unknown'}\nLanguages: ${visitorData.browser.languages.join(', ')}`,
                    inline: true
                },
                {
                    name: 'Windows',
                    value: `Window: ${visitorData.window.innerWidth}×${visitorData.window.innerHeight}\nOuter: ${visitorData.window.outerWidth}×${visitorData.window.outerHeight}\nPixel Ratio: ${visitorData.window.devicePixelRatio}`,
                    inline: true
                }
            ]
        });
        
        // Summary assumptions (one embed)
        embeds.push({
            title: 'Summary Assumptions',
            color: 0xf39c12,
            fields: [
                {
                    name: 'Assessments',
                    value: `Browser: ${browserAssumption}\nDevice: ${deviceAssumption}\nLocation Confidence: ${(visitorData.location.average ? 
                        `High (${visitorData.location.average.sources} sources)` : 
                        visitorData.location.primary ? 
                        `Medium (1 source)` : 
                        'Low/Unknown')}`,
                    inline: true
                },
                {
                    name: 'Key Info',
                    value: `IP: ${visitorData.location.ip || 'Unknown'}\nCity: ${visitorData.location.primary?.city || visitorData.location.secondary?.city || 'Unknown'}\nCountry: ${visitorData.location.primary?.country_name || visitorData.location.primary?.country || visitorData.location.secondary?.country || 'Unknown'}`,
                    inline: true
                },
                {
                    name: 'Screen Info',
                    value: `${visitorData.screen.width}×${visitorData.screen.height} (${visitorData.screen.colorDepth} bit)\n${visitorData.browser.hardwareConcurrency || 'Unknown'} core(s) · ${visitorData.browser.deviceMemory || 'unknown'}GB RAM`,
                    inline: true
                }
            ]
        });
        
        // All fingerprint details (one embed)
        if (visitorData.webgl.version) {
            embeds.push({
                title: 'WebGL Details',
                color: 0x9b59b6,
                fields: [
                    {
                        name: 'WebGL Rendering',
                        value: `Version: ${visitorData.webgl.version}\nVendor: ${visitorData.webgl.vendor ? 
                            visitorData.webgl.vendor.substring(0, 70) + '...' : 'Unknown'}`,
                        inline: true
                    },
                    {
                        name: 'Hardware',
                        value: `Renderer: ${visitorData.webgl.renderer ? 
                            visitorData.webgl.renderer.substring(0, 70) + '...' : 'Unknown'}`,
                        inline: true
                    }
                ]
            });
        }
        
        // Ensure we don't exceed 10 embeds
        if (embeds.length > 10) {
            console.warn(`Trimming embeds from ${embeds.length} to 10`);
            embeds.splice(10); // Keep only first 10 embeds
        }
        
        // Prepare and send data to Discord webhook
        const webhookData = {
            username: 'IP Logger Bot',
            embeds: embeds
        };
        
        const response = await fetch(WEBHOOK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(webhookData)
        });
        
        if (!response.ok) {
        } else {
        }
        
    } catch (error) {
    }
}

// Run the main function when the page loads
window.onload = logVisit;
