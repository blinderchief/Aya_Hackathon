/**
 * Aya Wallet MCP Server
 * 
 * This is the main server for handling MCP requests from the Aya Wallet app.
 * It routes natural language prompts to the appropriate MCP and returns results.
 */
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const BookingMCP = require('../booking-mcp/booking');
const HederaMCP = require('../hedera-mcp/hedera');
const CrossChainMCP = require('../cross-chain-mcp/bridge');
const DefiSwapMCP = require('../innovative-mcps/defi-swap');
const NftAuctionMCP = require('../innovative-mcps/nft-auction');
const Comput3 = require('./comput3');

// Load environment variables
dotenv.config();

// Initialize app
const app = express();
const PORT = process.env.PORT || 3000;

// Initialize Comput3
const comput3 = new Comput3();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname + '/../frontend'));

// Mock wallet provider for demo purposes
// In a real application, this would be provided by the Aya Wallet app
const mockWalletProvider = {
  address: '0x1234567890abcdef1234567890abcdef12345678',
  publicKey: '0x1234567890abcdef1234567890abcdef12345678',
  getSigner: () => {
    return {
      sendTransaction: async (tx) => {
        console.log('Mock transaction:', tx);
        return { 
          hash: 'mock_tx_hash_' + Math.floor(Math.random() * 1000000),
          wait: async () => ({ 
            transactionHash: 'mock_tx_hash_' + Math.floor(Math.random() * 1000000),
            blockNumber: 12345678
          })
        };
      }
    };
  }
};

// Initialize MCPs
const bookingMCP = new BookingMCP(mockWalletProvider);
const hederaMCP = new HederaMCP(mockWalletProvider);
const crossChainMCP = new CrossChainMCP(mockWalletProvider);
const defiSwapMCP = new DefiSwapMCP(mockWalletProvider);
const nftAuctionMCP = new NftAuctionMCP(mockWalletProvider);

// Main API endpoint for processing natural language prompts
app.post('/api/mcp', async (req, res) => {
  try {
    const { prompt } = req.body;
    const userDetails = req.body.userDetails || {
      userId: 'user123',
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
    };
    
    // If no prompt is provided, return error
    if (!prompt) {
      return res.status(400).json({ error: 'No prompt provided' });
    }
    
    console.log('Received prompt:', prompt);
    
    // Parse intent from prompt to determine which MCP to use
    const intent = await comput3.parsePrompt(prompt);
    console.log('Parsed intent:', intent);
    
    // Route to appropriate MCP based on intent
    let result;
    
    // Check for cancellation requests first
    if (prompt.toLowerCase().includes('cancel') && 
        (prompt.toLowerCase().includes('booking') || prompt.toLowerCase().includes('flight') || 
         prompt.toLowerCase().includes('reservation') || prompt.toLowerCase().includes('ticket') ||
         prompt.toLowerCase().includes('hotel'))) {
      console.log('Cancellation request detected');
      result = await bookingMCP.cancelBooking(prompt, userDetails);
    } else if (intent.category === 'booking' || prompt.toLowerCase().includes('book') || 
        prompt.toLowerCase().includes('flight') || prompt.toLowerCase().includes('hotel')) {
      // Route to Booking MCP
      if (prompt.toLowerCase().includes('flight')) {
        result = await bookingMCP.bookFlight(prompt, userDetails);
      } else if (prompt.toLowerCase().includes('hotel')) {
        result = await bookingMCP.bookHotel(prompt, userDetails);
      } else {
        // Default to flight booking
        result = await bookingMCP.bookFlight(prompt, userDetails);
      }
    } else if (intent.category === 'hedera' || prompt.toLowerCase().includes('hedera') || 
              prompt.toLowerCase().includes('token') || prompt.toLowerCase().includes('consensus')) {
      // Route to Hedera MCP
      if (prompt.toLowerCase().includes('token') || prompt.toLowerCase().includes('create token')) {
        result = await hederaMCP.createToken(prompt, userDetails);
      } else if (prompt.toLowerCase().includes('message') || prompt.toLowerCase().includes('consensus')) {
        result = await hederaMCP.submitConsensusMessage(prompt, userDetails);
      } else if (prompt.toLowerCase().includes('contract') || prompt.toLowerCase().includes('deploy')) {
        result = await hederaMCP.deployContract(prompt, userDetails);
      } else {
        // Default to token creation
        result = await hederaMCP.createToken(prompt, userDetails);
      }
    } else if (intent.category === 'bridge' || prompt.toLowerCase().includes('bridge') || 
              prompt.toLowerCase().includes('transfer') || prompt.toLowerCase().includes('cross-chain')) {
      // Route to Cross-Chain MCP
      result = await crossChainMCP.bridgeAssets(prompt, userDetails);
    } else if (intent.category === 'swap' || prompt.toLowerCase().includes('swap') || 
              prompt.toLowerCase().includes('exchange') || prompt.toLowerCase().includes('trade')) {
      // Route to DeFi Swap MCP
      result = await defiSwapMCP.swapTokens(prompt, userDetails);
    } else if (intent.category === 'nft' || prompt.toLowerCase().includes('nft') || 
              prompt.toLowerCase().includes('bid') || prompt.toLowerCase().includes('auction')) {
      // Route to NFT Auction MCP
      result = await nftAuctionMCP.bidOnNft(prompt, userDetails);
    } else {
      // If intent is unclear, generate a helpful response
      const response = await comput3.generateResponse({
        prompt,
        supportedCategories: ['booking', 'hedera', 'bridge', 'swap', 'nft']
      }, 'unclear_intent');
      
      result = {
        success: false,
        message: response || "I'm not sure what you're asking for. Try asking about booking flights, creating tokens on Hedera, bridging assets, swapping tokens, or bidding on NFTs."
      };
    }
    
    // Return result
    res.json(result);
  } catch (error) {
    console.error('Error processing prompt:', error);
    res.status(500).json({ 
      error: error.message || 'An error occurred while processing your request.',
      success: false
    });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version: '1.0.0' });
});

// Start server
app.listen(PORT, () => {
  console.log(`Aya Wallet MCP server running on port ${PORT}`);
});

module.exports = app;
