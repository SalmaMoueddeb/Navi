const fs = require('fs');

async function testFnac() {
  try {
    const html = await fetch('https://www.fnac.com/').then(r => r.text());
    
    // Very naive check for class or id substrings that might match
    const checks = [
      'didomi', 'tarteaucitron', 'axeptio', 'appconsent', 'onetrust', 'cmpbox', 'usercentrics', 'cookie',
      'newsletter-modal', 'newsletter-popup', 'newsletter-popin', 'interstitiel', 'interstitial-ad', 'popin-abo', 'paywall-modal'
    ];
    
    for (const check of checks) {
      if (html.toLowerCase().includes(check.toLowerCase())) {
        console.log('Matches:', check);
      }
    }
  } catch (e) {
    console.error(e);
  }
}

testFnac();
