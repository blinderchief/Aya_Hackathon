/**
 * Simple test script for the Aya Wallet MCP server
 * Run with: node test-mcp.js [prompt]
 */
const axios = require('axios');

async function testMcpServer() {
  // Check if a prompt was provided as a command line argument
  const providedPrompt = process.argv.slice(2).join(' ');
  
  if (providedPrompt) {
    console.log(`Testing specific prompt: "${providedPrompt}"`);
    await testPrompt(providedPrompt);
    return;
  }
  
  console.log('Testing Aya Wallet MCP Server with Gemini integration...');
  
  const testPrompts = [
    'Book a flight from New York to Delhi on August 8, 2025 returning August 10, 2025',
    'I need a hotel in Paris from August 15 to August 20, 2025',
    'Create a token on Hedera called MyToken with 1000 supply',
    'Bridge 5 ETH from Ethereum to Solana',
    'Swap 100 USDC for ETH',
    'Bid on a CryptoPunk NFT'
  ];
  
  for (const prompt of testPrompts) {
    await testPrompt(prompt);
  }
  
  console.log('\nAll tests completed.');
}

async function testPrompt(prompt) {
  console.log(`\nTesting prompt: "${prompt}"`);
  try {
    const response = await axios.post('http://localhost:3000/api/mcp', {
      prompt: prompt,
      userDetails: {
        userId: 'test-user-123',
        walletAddresses: {
          ethereum: '0x1234567890abcdef1234567890abcdef12345678',
          solana: 'DFvGgxNxS8xmWVNNAiWNxCjk9qiA5hpvDH8mUc7TbciA',
          hedera: '0.0.123456'
        },
        preferences: {
          preferredChain: 'ethereum',
          preferredToken: 'USDC',
          riskTolerance: 'medium'
        }
      }
    });
    
    console.log('Response Status:', response.status);
    console.log('Response:', JSON.stringify(response.data, null, 2));
  } catch (error) {
    console.error('Error Status:', error.response?.status);
    console.error('Error:', error.response?.data?.error || error.message);
    if (error.response?.data) {
      console.error('Full error response:', JSON.stringify(error.response.data, null, 2));
    }
    if (error.stack) {
      console.error('Error stack:', error.stack);
    }
  }
}

testMcpServer();

testMcpServer();

testMcpServer();
