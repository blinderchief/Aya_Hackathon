/**
 * DeFi Swap MCP
 * 
 * This MCP handles token swaps on DeFi protocols like Uniswap and Serum.
 * It compares rates across multiple DEXes and executes trades.
 */
const { ethers } = require('ethers');
const { Connection, PublicKey, Transaction } = require('@solana/web3.js');
const CryptoPaymentHook = require('../server/cryptoPaymentHook');
const Comput3 = require('../server/comput3');
require('dotenv').config();

class DefiSwapMCP {
  constructor(walletProvider) {
    this.walletProvider = walletProvider;
    this.paymentHook = new CryptoPaymentHook(walletProvider);
    this.comput3 = new Comput3();
    
    // Uniswap Router ABI (simplified for demo)
    this.uniswapABI = [
      "function getAmountsOut(uint amountIn, address[] memory path) public view returns (uint[] memory amounts)",
      "function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)",
      "function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable returns (uint[] memory amounts)",
      "function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)"
    ];
    
    // Token addresses on Ethereum
    this.ethereumTokens = {
      'ETH': '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', // Special address for ETH
      'WETH': '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      'USDC': '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      'USDT': '0xdAC17F958D2ee523a2206206994597C13D831ec7',
      'DAI': '0x6B175474E89094C44Da98b954EedeAC495271d0F',
      'WBTC': '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599'
    };
    
    // Initialize providers
    this.ethereumProvider = new ethers.JsonRpcProvider(
      `https://mainnet.infura.io/v3/${process.env.INFURA_KEY}`
    );
    
    this.solanaConnection = new Connection('https://api.mainnet-beta.solana.com');
  }

  /**
   * Swap tokens on DeFi protocols based on natural language prompt
   * @param {string} prompt - User's natural language request
   * @param {Object} userDetails - User preferences and payment details
   * @returns {Object} Swap transaction result
   */
  async swapTokens(prompt, userDetails) {
    try {
      // Parse user intent from prompt
      const intent = await this.comput3.parsePrompt(prompt);
      
      // Extract key information
      const { sourceToken, destinationToken, amount, chain, dex, slippageTolerance } = intent;
      
      if (!sourceToken || !destinationToken || !amount) {
        throw new Error('Please specify source token, destination token, and amount.');
      }

      // Default to Ethereum if chain not specified
      const selectedChain = chain?.toLowerCase() || 'ethereum';
      
      // Validate chain
      if (!['ethereum', 'solana'].includes(selectedChain)) {
        throw new Error(`Unsupported chain: ${selectedChain}. Supported chains: ethereum, solana.`);
      }
      
      // Determine which DEX to use
      const selectedDex = dex?.toLowerCase() || (selectedChain === 'ethereum' ? 'uniswap' : 'serum');
      
      // Set default slippage tolerance if not specified (0.5%)
      const finalSlippageTolerance = slippageTolerance || 0.5;
      
      // Get swap quotes from different DEXes
      const quotes = await this.getSwapQuotes({
        sourceToken,
        destinationToken,
        amount,
        chain: selectedChain,
        slippageTolerance: finalSlippageTolerance
      });
      
      // Present options to user
      const selectedQuote = await this.comput3.presentOptions(quotes, userDetails);
      
      // Prepare transaction based on selected quote
      const swapDetails = {
        chain: selectedChain,
        dex: selectedQuote.dex,
        sourceToken,
        destinationToken,
        amount,
        estimatedOutput: selectedQuote.estimatedOutput,
        minimumOutput: selectedQuote.minimumOutput,
        priceImpact: selectedQuote.priceImpact,
        fees: selectedQuote.fees
      };
      
      // Execute swap based on chain
      let swapResult;
      if (selectedChain === 'ethereum') {
        swapResult = await this.executeEthereumSwap(swapDetails);
      } else if (selectedChain === 'solana') {
        swapResult = await this.executeSolanaSwap(swapDetails);
      }
      
      // Generate natural language response
      const response = await this.comput3.generateResponse({
        sourceToken,
        destinationToken,
        inputAmount: amount,
        outputAmount: swapResult.actualOutput,
        dex: selectedQuote.dex,
        txHash: swapResult.txHash
      }, 'token_swap');
      
      return {
        success: true,
        sourceToken,
        destinationToken,
        inputAmount: amount,
        outputAmount: swapResult.actualOutput,
        dex: selectedQuote.dex,
        txHash: swapResult.txHash,
        message: response
      };
    } catch (error) {
      console.error('Error in swapTokens:', error);
      throw error;
    }
  }

  /**
   * Get swap quotes from different DEXes
   * @param {Object} params - Quote parameters
   * @returns {Array} List of swap quotes
   * @private
   */
  async getSwapQuotes(params) {
    try {
      if (params.chain === 'ethereum') {
        return await this.getEthereumSwapQuotes(params);
      } else if (params.chain === 'solana') {
        return await this.getSolanaSwapQuotes(params);
      }
      throw new Error(`Unsupported chain: ${params.chain}`);
    } catch (error) {
      console.error('Error getting swap quotes:', error);
      throw error;
    }
  }

  /**
   * Get swap quotes from Ethereum DEXes
   * @param {Object} params - Quote parameters
   * @returns {Array} List of swap quotes
   * @private
   */
  async getEthereumSwapQuotes(params) {
    try {
      const quotes = [];
      
      // Get Uniswap quote
      const uniswapRouter = new ethers.Contract(
        '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D', // Uniswap V2 Router
        this.uniswapABI,
        this.ethereumProvider
      );
      
      // Determine token paths
      const sourceTokenAddress = this.ethereumTokens[params.sourceToken.toUpperCase()];
      const destTokenAddress = this.ethereumTokens[params.destinationToken.toUpperCase()];
      
      if (!sourceTokenAddress || !destTokenAddress) {
        throw new Error(`Unsupported token: ${!sourceTokenAddress ? params.sourceToken : params.destinationToken}`);
      }
      
      // Direct path
      const directPath = [sourceTokenAddress, destTokenAddress];
      
      // Path through WETH if neither token is WETH
      let wethPath = null;
      if (sourceTokenAddress !== this.ethereumTokens['WETH'] && destTokenAddress !== this.ethereumTokens['WETH']) {
        wethPath = [sourceTokenAddress, this.ethereumTokens['WETH'], destTokenAddress];
      }
      
      // Determine amount in smallest unit
      const decimals = params.sourceToken.toUpperCase() === 'USDC' ? 6 : 18;
      const amountIn = ethers.parseUnits(params.amount, decimals);
      
      // Get amounts out
      const directAmountsOut = await uniswapRouter.getAmountsOut(amountIn, directPath);
      const directAmountOut = directAmountsOut[directAmountsOut.length - 1];
      
      // Calculate minimum amount out with slippage
      const slippageBasisPoints = Math.floor(params.slippageTolerance * 100);
      const minimumAmountOut = directAmountOut * BigInt(10000 - slippageBasisPoints) / 10000n;
      
      // Calculate estimated output in user-readable format
      const outputDecimals = params.destinationToken.toUpperCase() === 'USDC' ? 6 : 18;
      const estimatedOutput = ethers.formatUnits(directAmountOut, outputDecimals);
      const minimumOutput = ethers.formatUnits(minimumAmountOut, outputDecimals);
      
      // Add Uniswap quote
      quotes.push({
        dex: 'Uniswap V2',
        sourceToken: params.sourceToken,
        destinationToken: params.destinationToken,
        inputAmount: params.amount,
        estimatedOutput,
        minimumOutput,
        priceImpact: '0.3%', // Simplified, should calculate actual price impact
        fees: '0.3%',
        route: 'Direct'
      });
      
      // If we have a WETH path, get that quote too
      if (wethPath) {
        const wethAmountsOut = await uniswapRouter.getAmountsOut(amountIn, wethPath);
        const wethAmountOut = wethAmountsOut[wethAmountsOut.length - 1];
        const wethMinimumAmountOut = wethAmountOut * BigInt(10000 - slippageBasisPoints) / 10000n;
        
        const wethEstimatedOutput = ethers.formatUnits(wethAmountOut, outputDecimals);
        const wethMinimumOutput = ethers.formatUnits(wethMinimumAmountOut, outputDecimals);
        
        quotes.push({
          dex: 'Uniswap V2',
          sourceToken: params.sourceToken,
          destinationToken: params.destinationToken,
          inputAmount: params.amount,
          estimatedOutput: wethEstimatedOutput,
          minimumOutput: wethMinimumOutput,
          priceImpact: '0.6%', // Higher due to multiple hops
          fees: '0.6%', // 0.3% per hop
          route: 'Via WETH'
        });
      }
      
      // Simulate quotes from other DEXes (in a real app, we would query them)
      quotes.push({
        dex: 'Sushiswap',
        sourceToken: params.sourceToken,
        destinationToken: params.destinationToken,
        inputAmount: params.amount,
        estimatedOutput: (parseFloat(estimatedOutput) * 0.99).toFixed(6), // Slightly worse rate
        minimumOutput: (parseFloat(minimumOutput) * 0.99).toFixed(6),
        priceImpact: '0.35%',
        fees: '0.3%',
        route: 'Direct'
      });
      
      quotes.push({
        dex: '1inch',
        sourceToken: params.sourceToken,
        destinationToken: params.destinationToken,
        inputAmount: params.amount,
        estimatedOutput: (parseFloat(estimatedOutput) * 1.01).toFixed(6), // Slightly better rate due to aggregation
        minimumOutput: (parseFloat(minimumOutput) * 1.01).toFixed(6),
        priceImpact: '0.25%',
        fees: '0.3%',
        route: 'Aggregated'
      });
      
      return quotes;
    } catch (error) {
      console.error('Error getting Ethereum swap quotes:', error);
      throw error;
    }
  }

  /**
   * Get swap quotes from Solana DEXes
   * @param {Object} params - Quote parameters
   * @returns {Array} List of swap quotes
   * @private
   */
  async getSolanaSwapQuotes(params) {
    // Simplified for demo purposes
    return [
      {
        dex: 'Serum',
        sourceToken: params.sourceToken,
        destinationToken: params.destinationToken,
        inputAmount: params.amount,
        estimatedOutput: (parseFloat(params.amount) * 10).toFixed(6), // Simplified conversion
        minimumOutput: (parseFloat(params.amount) * 10 * (1 - params.slippageTolerance / 100)).toFixed(6),
        priceImpact: '0.2%',
        fees: '0.22%',
        route: 'Direct'
      },
      {
        dex: 'Raydium',
        sourceToken: params.sourceToken,
        destinationToken: params.destinationToken,
        inputAmount: params.amount,
        estimatedOutput: (parseFloat(params.amount) * 10.05).toFixed(6), // Slightly better rate
        minimumOutput: (parseFloat(params.amount) * 10.05 * (1 - params.slippageTolerance / 100)).toFixed(6),
        priceImpact: '0.1%',
        fees: '0.25%',
        route: 'Direct'
      }
    ];
  }

  /**
   * Execute a token swap on Ethereum
   * @param {Object} params - Swap parameters
   * @returns {Object} Swap transaction result
   * @private
   */
  async executeEthereumSwap(params) {
    try {
      // Connect to DEX router
      let routerAddress;
      if (params.dex === 'Uniswap V2') {
        routerAddress = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';
      } else if (params.dex === 'Sushiswap') {
        routerAddress = '0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F';
      } else {
        // For 1inch, we would use their API instead
        routerAddress = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D'; // Default to Uniswap for demo
      }
      
      const router = new ethers.Contract(
        routerAddress,
        this.uniswapABI,
        new ethers.Wallet(this.walletProvider.privateKey, this.ethereumProvider)
      );
      
      // Determine token paths
      const sourceTokenAddress = this.ethereumTokens[params.sourceToken.toUpperCase()];
      const destTokenAddress = this.ethereumTokens[params.destinationToken.toUpperCase()];
      
      // Determine path based on route
      let path;
      if (params.route === 'Direct') {
        path = [sourceTokenAddress, destTokenAddress];
      } else if (params.route === 'Via WETH') {
        path = [sourceTokenAddress, this.ethereumTokens['WETH'], destTokenAddress];
      } else {
        // Default to direct path
        path = [sourceTokenAddress, destTokenAddress];
      }
      
      // Calculate amounts
      const sourceDecimals = params.sourceToken.toUpperCase() === 'USDC' ? 6 : 18;
      const destDecimals = params.destinationToken.toUpperCase() === 'USDC' ? 6 : 18;
      
      const amountIn = ethers.parseUnits(params.amount, sourceDecimals);
      const minimumAmountOut = ethers.parseUnits(params.minimumOutput, destDecimals);
      
      // Set deadline to 20 minutes from now
      const deadline = Math.floor(Date.now() / 1000) + 1200;
      
      // Execute swap based on token types
      let tx;
      if (params.sourceToken.toUpperCase() === 'ETH') {
        // Swap ETH for tokens
        tx = await router.swapExactETHForTokens(
          minimumAmountOut,
          [this.ethereumTokens['WETH'], destTokenAddress], // Path always starts with WETH
          this.walletProvider.address,
          deadline,
          { value: amountIn }
        );
      } else if (params.destinationToken.toUpperCase() === 'ETH') {
        // Swap tokens for ETH
        
        // First, approve router to spend tokens
        const tokenContract = new ethers.Contract(
          sourceTokenAddress,
          ["function approve(address spender, uint256 amount) external returns (bool)"],
          new ethers.Wallet(this.walletProvider.privateKey, this.ethereumProvider)
        );
        
        await tokenContract.approve(routerAddress, amountIn);
        
        // Then swap
        tx = await router.swapExactTokensForETH(
          amountIn,
          minimumAmountOut,
          [sourceTokenAddress, this.ethereumTokens['WETH']], // Path always ends with WETH
          this.walletProvider.address,
          deadline
        );
      } else {
        // Swap tokens for tokens
        
        // First, approve router to spend tokens
        const tokenContract = new ethers.Contract(
          sourceTokenAddress,
          ["function approve(address spender, uint256 amount) external returns (bool)"],
          new ethers.Wallet(this.walletProvider.privateKey, this.ethereumProvider)
        );
        
        await tokenContract.approve(routerAddress, amountIn);
        
        // Then swap
        tx = await router.swapExactTokensForTokens(
          amountIn,
          minimumAmountOut,
          path,
          this.walletProvider.address,
          deadline
        );
      }
      
      // Wait for transaction confirmation
      const receipt = await tx.wait();
      
      // In a real application, we would parse the logs to get the actual output amount
      // For demo, we'll use the estimated output
      return {
        txHash: receipt.hash,
        actualOutput: params.estimatedOutput
      };
    } catch (error) {
      console.error('Error executing Ethereum swap:', error);
      throw error;
    }
  }

  /**
   * Execute a token swap on Solana
   * @param {Object} params - Swap parameters
   * @returns {Object} Swap transaction result
   * @private
   */
  async executeSolanaSwap(params) {
    // Simplified for demo purposes
    return {
      txHash: 'simulated_solana_swap_tx_hash',
      actualOutput: params.estimatedOutput
    };
  }
}

module.exports = DefiSwapMCP;
