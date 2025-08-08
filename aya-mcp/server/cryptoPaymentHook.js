/**
 * Crypto Payment Hook
 * 
 * This module provides secure transaction handling for all MCPs.
 * It prepares, signs, and submits cryptocurrency transactions with user approval.
 */
const { ethers } = require('ethers');
const { Connection, PublicKey, Transaction, SystemProgram } = require('@solana/web3.js');
const { Client, TransferTransaction, Hbar } = require('@hashgraph/sdk');
require('dotenv').config();

class CryptoPaymentHook {
  constructor(walletProvider) {
    this.walletProvider = walletProvider; // MetaMask, Phantom, or Aya native wallet
  }

  /**
   * Prepare a transaction for user approval
   * @param {Object} payment - Payment details
   * @param {string} payment.chain - 'ethereum', 'solana', or 'hedera'
   * @param {string} payment.token - Token symbol (e.g., 'ETH', 'SOL', 'HBAR', 'USDC')
   * @param {string} payment.amount - Amount in string format
   * @param {string} payment.recipient - Recipient address
   * @returns {Object} Transaction details for approval
   */
  async prepareTransaction(payment) {
    // Validate payment details
    if (!payment.chain || !payment.token || !payment.amount || !payment.recipient) {
      throw new Error('Invalid payment details');
    }
    
    // Validate blockchain address based on chain
    this.validateAddress(payment.chain, payment.recipient);

    // Check if amount is too large (requires multi-sig)
    const requiresMultiSig = this.requiresMultiSignature(payment);

    let txDetails;
    switch (payment.chain.toLowerCase()) {
      case 'ethereum':
        txDetails = await this.prepareEthereumTransaction(payment);
        break;
      case 'solana':
        txDetails = await this.prepareSolanaTransaction(payment);
        break;
      case 'hedera':
        txDetails = await this.prepareHederaTransaction(payment);
        break;
      default:
        throw new Error('Unsupported blockchain');
    }

    return {
      ...txDetails,
      requiresMultiSig
    };
  }

  /**
   * Execute a transaction after user approval
   * @param {Object} txDetails - Transaction details from prepareTransaction
   * @param {boolean} userApproved - Whether the user approved the transaction
   * @returns {Object} Transaction result with hash/ID
   */
  async executeTransaction(txDetails, userApproved) {
    if (!userApproved) {
      throw new Error('Transaction rejected by user');
    }

    switch (txDetails.chain.toLowerCase()) {
      case 'ethereum':
        return await this.executeEthereumTransaction(txDetails);
      case 'solana':
        return await this.executeSolanaTransaction(txDetails);
      case 'hedera':
        return await this.executeHederaTransaction(txDetails);
      default:
        throw new Error('Unsupported blockchain');
    }
  }

  /**
   * Determine if a transaction requires multi-signature
   * @param {Object} payment - Payment details
   * @returns {boolean} Whether multi-signature is required
   */
  requiresMultiSignature(payment) {
    // For USDC or USD-equivalent tokens, check if amount > 1000
    if (payment.token === 'USDC' && parseFloat(payment.amount) > 1000) {
      return true;
    }
    
    // Add other conditions for different tokens if needed
    return false;
  }

  /**
   * Validate that an address is correct for the given blockchain
   * @param {string} chain - Blockchain name (ethereum, solana, hedera)
   * @param {string} address - Address to validate
   * @returns {boolean} Whether the address is valid
   */
  validateAddress(chain, address) {
    switch (chain.toLowerCase()) {
      case 'ethereum': 
        // Ethereum addresses must be 42 characters including 0x prefix
        if (!ethers.isAddress(address)) {
          throw new Error(`Invalid Ethereum address: ${address}`);
        }
        break;
      case 'solana':
        // Validate Solana address
        try {
          new PublicKey(address);
        } catch (error) {
          throw new Error(`Invalid Solana address: ${address}`);
        }
        break;
      case 'hedera':
        // Basic validation for Hedera account IDs (e.g., 0.0.12345)
        if (!/^\d+\.\d+\.\d+$/.test(address)) {
          throw new Error(`Invalid Hedera account ID: ${address}`);
        }
        break;
      default:
        throw new Error(`Unsupported blockchain: ${chain}`);
    }
    return true;
  }

  // ======= Ethereum-specific methods =======
  
  async prepareEthereumTransaction(payment) {
    // Connect to Ethereum via Infura
    const provider = new ethers.JsonRpcProvider(
      `https://mainnet.infura.io/v3/${process.env.INFURA_KEY}`
    );
    
    // Get current gas price
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.gasPrice;
    const gasPriceGwei = ethers.formatUnits(gasPrice, "gwei");
    
    // If token is ETH, prepare native ETH transaction
    if (payment.token === 'ETH') {
      const nonce = await provider.getTransactionCount(this.walletProvider.address);
      
      const txDetails = {
        chain: 'ethereum',
        to: payment.recipient,
        value: ethers.parseEther(payment.amount),
        gasLimit: BigInt(21000),
        gasPrice: gasPrice,
        nonce: nonce
      };
      
      return {
        ...txDetails,
        displayInfo: {
          token: payment.token,
          amount: payment.amount,
          recipient: payment.recipient,
          gasFee: `${(21000n * gasPrice / 10n**18n).toString()} ETH`,
          estimatedTotal: (parseFloat(payment.amount) + Number(21000n * gasPrice / 10n**18n)).toFixed(6)
        }
      };
    } 
    // If token is USDC or other ERC-20, prepare token transaction
    else {
      // For simplicity, we're using a hardcoded USDC address
      const usdcAddress = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'; // Ethereum Mainnet USDC
      
      // Create contract instance
      const abi = ["function transfer(address to, uint amount) returns (bool)"];
      const tokenContract = new ethers.Contract(usdcAddress, abi, provider);
      
      // Prepare transaction
      const decimals = 6; // USDC has 6 decimals
      const amount = ethers.parseUnits(payment.amount, decimals);
      const nonce = await provider.getTransactionCount(this.walletProvider.address);
      
      // Create function data
      const data = tokenContract.interface.encodeFunctionData("transfer", [payment.recipient, amount]);
      
      const txDetails = {
        chain: 'ethereum',
        to: usdcAddress,
        data: data,
        gasLimit: BigInt(65000), // ERC20 transfers need more gas
        gasPrice: gasPrice,
        nonce: nonce
      };
      
      return {
        ...txDetails,
        displayInfo: {
          token: payment.token,
          amount: payment.amount,
          recipient: payment.recipient,
          gasFee: `${Number(65000n * gasPrice / 10n**18n).toFixed(6)} ETH`,
          estimatedTotal: `${payment.amount} ${payment.token} + ${Number(65000n * gasPrice / 10n**18n).toFixed(6)} ETH`
        }
      };
    }
  }
  
  async executeEthereumTransaction(txDetails) {
    try {
      // Connect to Ethereum via Infura
      const provider = new ethers.JsonRpcProvider(
        `https://mainnet.infura.io/v3/${process.env.INFURA_KEY}`
      );
      
      // Get signer from wallet provider
      const signer = this.walletProvider.getSigner();
      
      // Create and sign transaction
      const tx = await signer.sendTransaction({
        to: txDetails.to,
        value: txDetails.value || 0n,
        gasLimit: txDetails.gasLimit,
        gasPrice: txDetails.gasPrice,
        nonce: txDetails.nonce,
        data: txDetails.data || '0x'
      });
      
      // Wait for confirmation
      const receipt = await tx.wait(1); // Wait for 1 confirmation
      
      return {
        success: true,
        txHash: receipt.hash,
        blockNumber: receipt.blockNumber
      };
    } catch (error) {
      console.error('Error executing Ethereum transaction:', error);
      return {
        success: false,
        error: error.message,
        chain: 'ethereum'
      };
    }
  }

  // ======= Solana-specific methods =======
  
  async prepareSolanaTransaction(payment) {
    // Connect to Solana
    const connection = new Connection('https://api.mainnet-beta.solana.com');
    
    // For simplicity, we're using a basic SOL transfer here
    if (payment.token === 'SOL') {
      const sender = new PublicKey(this.walletProvider.publicKey);
      const recipient = new PublicKey(payment.recipient);
      
      // Calculate recent blockhash for transaction
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
      
      // Create transaction object
      const transaction = new Transaction({
        feePayer: sender,
        recentBlockhash: blockhash
      }).add(
        SystemProgram.transfer({
          fromPubkey: sender,
          toPubkey: recipient,
          lamports: Math.round(parseFloat(payment.amount) * 1e9) // Convert SOL to lamports
        })
      );
      
      // Get estimated fee
      const fee = await connection.getFeeForMessage(transaction.compileMessage());
      
      return {
        chain: 'solana',
        transaction: transaction,
        lastValidBlockHeight: lastValidBlockHeight,
        displayInfo: {
          token: payment.token,
          amount: payment.amount,
          recipient: payment.recipient,
          gasFee: `${fee / 1e9} SOL`,
          estimatedTotal: (parseFloat(payment.amount) + fee / 1e9).toFixed(9)
        }
      };
    } else {
      // Handling SPL tokens would be more complex
      throw new Error('SPL token transfers not implemented in this demo');
    }
  }
  
  async executeSolanaTransaction(txDetails) {
    try {
      const connection = new Connection('https://api.mainnet-beta.solana.com');
      
      // Sign transaction with wallet
      const signedTx = await this.walletProvider.signTransaction(txDetails.transaction);
      
      // Send transaction
      const signature = await connection.sendRawTransaction(signedTx.serialize());
      
      // Confirm transaction with timeout
      await connection.confirmTransaction({
        signature,
        blockhash: txDetails.transaction.recentBlockhash,
        lastValidBlockHeight: txDetails.lastValidBlockHeight
      });
      
      return {
        success: true,
        txHash: signature,
        blockHeight: txDetails.lastValidBlockHeight
      };
    } catch (error) {
      console.error('Error executing Solana transaction:', error);
      return {
        success: false,
        error: error.message,
        chain: 'solana'
      };
    }
  }

  // ======= Hedera-specific methods =======
  
  async prepareHederaTransaction(payment) {
    try {
      // Initialize Hedera client
      const client = Client.forMainnet();
      client.setOperator(
        process.env.HEDERA_ACCOUNT,
        process.env.HEDERA_PRIVATE_KEY
      );
      
      // For HBAR transfers
      if (payment.token === 'HBAR') {
        // Create transaction
        const transaction = new TransferTransaction()
          .addHbarTransfer(process.env.HEDERA_ACCOUNT, Hbar.fromString(`-${payment.amount}`))
          .addHbarTransfer(payment.recipient, Hbar.fromString(payment.amount))
          .freezeWith(client);
        
        return {
          chain: 'hedera',
          transaction: transaction,
          client: client,
          displayInfo: {
            token: payment.token,
            amount: payment.amount,
            recipient: payment.recipient,
            gasFee: '~0.001 HBAR', // Fixed fee for simple transfers
            estimatedTotal: (parseFloat(payment.amount) + 0.001).toFixed(3)
          }
        };
      } else {
        // Handling HTS token transfers would be more complex
        throw new Error('HTS token transfers not implemented in this demo');
      }
    } catch (error) {
      console.error('Error preparing Hedera transaction:', error);
      return {
        success: false,
        error: error.message,
        chain: 'hedera'
      };
    }
  }
  
  async executeHederaTransaction(txDetails) {
    try {
      // Sign with the wallet's private key
      const signedTx = await txDetails.transaction.sign(this.walletProvider.privateKey);
      
      // Execute transaction
      const response = await signedTx.execute(txDetails.client);
      
      // Get receipt
      const receipt = await response.getReceipt(txDetails.client);
      
      return {
        success: receipt.status.toString() === 'SUCCESS',
        txId: response.transactionId.toString(),
        status: receipt.status.toString()
      };
    } catch (error) {
      console.error('Error executing Hedera transaction:', error);
      return {
        success: false,
        error: error.message,
        chain: 'hedera'
      };
    }
  }
}

module.exports = CryptoPaymentHook;
