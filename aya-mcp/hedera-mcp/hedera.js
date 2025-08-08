/**
 * Hedera MCP
 * 
 * This MCP handles Hedera-specific operations such as token creation,
 * consensus messaging, and smart contract deployment.
 */
const {
  Client,
  TokenCreateTransaction,
  TokenType,
  TokenSupplyType,
  TokenInfoQuery,
  TransferTransaction,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  Hbar,
  ContractCreateFlow,
  ContractExecuteTransaction,
  ContractFunctionParameters
} = require('@hashgraph/sdk');
const CryptoPaymentHook = require('../server/cryptoPaymentHook');
const Comput3 = require('../server/comput3');
require('dotenv').config();

class HederaMCP {
  constructor(walletProvider) {
    this.walletProvider = walletProvider;
    this.paymentHook = new CryptoPaymentHook(walletProvider);
    this.comput3 = new Comput3();
    
    // Initialize Hedera client
    this.client = Client.forMainnet().setOperator(
      process.env.HEDERA_ACCOUNT,
      process.env.HEDERA_PRIVATE_KEY
    );
  }

  /**
   * Create a token on Hedera based on natural language prompt
   * @param {string} prompt - User's natural language request
   * @param {Object} userDetails - User preferences and payment details
   * @returns {Object} Token creation result
   */
  async createToken(prompt, userDetails) {
    try {
      // Parse user intent from prompt
      const intent = await this.comput3.parsePrompt(prompt);
      
      // Extract key information
      const { name, symbol, initialSupply, decimals, tokenType } = intent;
      
      if (!name || !symbol || !initialSupply) {
        throw new Error('Please provide a token name, symbol, and initial supply.');
      }

      // Prepare crypto payment for fees
      const paymentDetails = {
        chain: 'hedera',
        token: 'HBAR',
        amount: '10', // Fixed fee of 10 HBAR for token creation
        recipient: process.env.PAYMENT_RECEIVER
      };
      
      const txDetails = await this.paymentHook.prepareTransaction(paymentDetails);
      
      // In a real app, we would wait for user approval here
      // For demo purposes, we'll assume the user approved
      const userApproved = true;
      
      // Execute transaction if approved
      if (userApproved) {
        await this.paymentHook.executeTransaction(txDetails, userApproved);
        
        // Create token on Hedera
        const tokenCreateTx = new TokenCreateTransaction()
          .setTokenName(name)
          .setTokenSymbol(symbol)
          .setTokenType(tokenType === 'fungible' ? TokenType.FungibleCommon : TokenType.NonFungibleUnique)
          .setDecimals(decimals || 0)
          .setInitialSupply(initialSupply)
          .setTreasuryAccountId(process.env.HEDERA_ACCOUNT)
          .setSupplyType(TokenSupplyType.Infinite)
          .setSupplyKey(this.client.operatorPublicKey)
          .setAdminKey(this.client.operatorPublicKey)
          .setFreezeKey(this.client.operatorPublicKey)
          .setWipeKey(this.client.operatorPublicKey)
          .freezeWith(this.client);
        
        // Sign and execute the transaction
        const signedTx = await tokenCreateTx.sign(this.walletProvider.privateKey);
        const txResponse = await signedTx.execute(this.client);
        
        // Get the receipt
        const receipt = await txResponse.getReceipt(this.client);
        const tokenId = receipt.tokenId.toString();
        
        // Query token info to verify
        const tokenInfo = await new TokenInfoQuery()
          .setTokenId(tokenId)
          .execute(this.client);
        
        // Generate natural language response
        const response = await this.comput3.generateResponse({
          tokenId,
          name,
          symbol,
          initialSupply,
          decimals: decimals || 0,
          tokenType: tokenType || 'fungible'
        }, 'token_creation');
        
        return {
          success: true,
          tokenId,
          name: tokenInfo.name,
          symbol: tokenInfo.symbol,
          initialSupply,
          txId: txResponse.transactionId.toString(),
          message: response
        };
      } else {
        throw new Error('Transaction rejected by user');
      }
    } catch (error) {
      console.error('Error in createToken:', error);
      throw error;
    }
  }

  /**
   * Submit a message to Hedera Consensus Service (HCS)
   * @param {string} prompt - User's natural language request
   * @param {Object} userDetails - User preferences and payment details
   * @returns {Object} HCS submission result
   */
  async submitConsensusMessage(prompt, userDetails) {
    try {
      // Parse user intent from prompt
      const intent = await this.comput3.parsePrompt(prompt);
      
      // Extract key information
      const { message, topicId, createTopic } = intent;
      
      if (!message) {
        throw new Error('Please provide a message to submit to HCS.');
      }

      let finalTopicId;
      
      // Create a new topic if requested or if no topic ID is provided
      if (createTopic || !topicId) {
        // Prepare crypto payment for fees
        const createTopicPayment = {
          chain: 'hedera',
          token: 'HBAR',
          amount: '2', // Fixed fee of 2 HBAR for topic creation
          recipient: process.env.PAYMENT_RECEIVER
        };
        
        const createTxDetails = await this.paymentHook.prepareTransaction(createTopicPayment);
        const createApproved = true; // Assume user approved
        
        if (createApproved) {
          await this.paymentHook.executeTransaction(createTxDetails, createApproved);
          
          // Create a new topic
          const topicCreateTx = new TopicCreateTransaction()
            .setAdminKey(this.client.operatorPublicKey)
            .setSubmitKey(this.client.operatorPublicKey)
            .setTopicMemo(`Created by Aya Wallet for ${userDetails.userId || 'user'}`)
            .freezeWith(this.client);
          
          const signedCreateTx = await topicCreateTx.sign(this.walletProvider.privateKey);
          const createResponse = await signedCreateTx.execute(this.client);
          const createReceipt = await createResponse.getReceipt(this.client);
          
          finalTopicId = createReceipt.topicId.toString();
        } else {
          throw new Error('Topic creation transaction rejected by user');
        }
      } else {
        finalTopicId = topicId;
      }
      
      // Prepare crypto payment for message submission
      const submitPayment = {
        chain: 'hedera',
        token: 'HBAR',
        amount: '0.5', // Fixed fee of 0.5 HBAR for message submission
        recipient: process.env.PAYMENT_RECEIVER
      };
      
      const submitTxDetails = await this.paymentHook.prepareTransaction(submitPayment);
      const submitApproved = true; // Assume user approved
      
      if (submitApproved) {
        await this.paymentHook.executeTransaction(submitTxDetails, submitApproved);
        
        // Submit message to the topic
        const submitTx = new TopicMessageSubmitTransaction()
          .setTopicId(finalTopicId)
          .setMessage(message)
          .freezeWith(this.client);
        
        const signedSubmitTx = await submitTx.sign(this.walletProvider.privateKey);
        const submitResponse = await signedSubmitTx.execute(this.client);
        const submitReceipt = await submitResponse.getReceipt(this.client);
        
        // Generate natural language response
        const response = await this.comput3.generateResponse({
          topicId: finalTopicId,
          messageSubmitted: message,
          sequenceNumber: submitReceipt.topicSequenceNumber.toString()
        }, 'hcs_message');
        
        return {
          success: true,
          topicId: finalTopicId,
          message,
          sequenceNumber: submitReceipt.topicSequenceNumber.toString(),
          txId: submitResponse.transactionId.toString(),
          consensusTimestamp: submitResponse.transactionId.validStart.toString(),
          message: response
        };
      } else {
        throw new Error('Message submission transaction rejected by user');
      }
    } catch (error) {
      console.error('Error in submitConsensusMessage:', error);
      throw error;
    }
  }

  /**
   * Deploy a smart contract on Hedera
   * @param {string} prompt - User's natural language request
   * @param {Object} userDetails - User preferences and payment details
   * @returns {Object} Contract deployment result
   */
  async deployContract(prompt, userDetails) {
    try {
      // Parse user intent from prompt
      const intent = await this.comput3.parsePrompt(prompt);
      
      // Extract key information
      const { contractType, bytecode, constructorParams } = intent;
      
      if (!contractType && !bytecode) {
        throw new Error('Please provide a contract type or bytecode.');
      }

      let finalBytecode;
      
      // For predefined contract types
      if (contractType && !bytecode) {
        switch (contractType.toLowerCase()) {
          case 'erc20':
            finalBytecode = '0x608060405234801561001057600080fd5b5060405161075d38038061075d83398...'; // ERC-20 bytecode (truncated for example)
            break;
          case 'erc721':
            finalBytecode = '0x608060405234801561001057600080fd5b5060405161082d38038061082d83398...'; // ERC-721 bytecode (truncated for example)
            break;
          default:
            throw new Error(`Unsupported contract type: ${contractType}`);
        }
      } else {
        finalBytecode = bytecode;
      }
      
      // Prepare crypto payment for contract deployment
      const deploymentPayment = {
        chain: 'hedera',
        token: 'HBAR',
        amount: '20', // Fixed fee of 20 HBAR for contract deployment
        recipient: process.env.PAYMENT_RECEIVER
      };
      
      const txDetails = await this.paymentHook.prepareTransaction(deploymentPayment);
      const userApproved = true; // Assume user approved
      
      if (userApproved) {
        await this.paymentHook.executeTransaction(txDetails, userApproved);
        
        // Deploy the contract
        const contractCreateTx = new ContractCreateFlow()
          .setGas(100000)
          .setBytecode(finalBytecode)
          .setConstructorParameters(new ContractFunctionParameters().addString('name').addString('symbol'));
        
        const contractResponse = await contractCreateTx.execute(this.client);
        const contractReceipt = await contractResponse.getReceipt(this.client);
        const contractId = contractReceipt.contractId.toString();
        
        // Generate natural language response
        const response = await this.comput3.generateResponse({
          contractId,
          contractType: contractType || 'custom',
          gasUsed: 100000
        }, 'contract_deployment');
        
        return {
          success: true,
          contractId,
          contractType: contractType || 'custom',
          txId: contractResponse.transactionId.toString(),
          message: response
        };
      } else {
        throw new Error('Contract deployment transaction rejected by user');
      }
    } catch (error) {
      console.error('Error in deployContract:', error);
      throw error;
    }
  }
}

module.exports = HederaMCP;
