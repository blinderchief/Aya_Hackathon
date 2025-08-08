const { GoogleGenerativeAI } = require('@google/generative-ai');
require('dotenv').config();

class GeminiService {
  constructor() {
    this.genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    this.model = this.genAI.getGenerativeModel({ model: process.env.GEMINI_MODEL || 'gemini-pro' });
  }

  /**
   * Internal method to generate content with Gemini
   * @param {string} prompt - The prompt to send to Gemini
   * @returns {string} The response text
   * @private
   */
  async _generateContent(prompt) {
    try {
      const result = await this.model.generateContent(prompt);
      const response = result.response;
      return response.text();
    } catch (error) {
      console.error('Error generating content with Gemini:', error);
      throw error;
    }
  }

  /**
   * Parse a user prompt to extract intent and details
   * @param {string} prompt - The user's natural language input
   * @returns {Object} Extracted intent and details
   */
  async parsePrompt(prompt) {
    try {
      // Check for cancellation requests first
      const cancellationPattern = /cancel(?:lation)?(?:\s+(?:my|the|this|that|recent|last|latest|above))?\s+(?:flight|booking|reservation|ticket|trip|hotel)/i;
      if (cancellationPattern.test(prompt)) {
        return {
          category: "booking",
          action: "cancel_booking",
          parameters: {
            // Extract booking ID if present
            bookingId: (prompt.match(/(?:booking|reservation|confirmation|reference)\s*(?:id|number|#)?\s*:?\s*([A-Z]+\d+)/i) || 
                         prompt.match(/([A-Z]+\d+)/))?.[1] || null
          }
        };
      }
      
      // Create a structured prompt for Gemini to extract intent
      const structuredPrompt = `
        Analyze the following user request and extract the intent and relevant details:
        
        User Request: "${prompt}"
        
        Please format your response as a JSON object with the following structure:
        {
          "category": "booking|hedera|bridge|swap|nft|unclear",
          "action": "specific action user wants to take",
          "parameters": {
            // Any relevant parameters extracted from the request
          }
        }
      `;
      
      const response = await this._generateContent(structuredPrompt);
      
      // Extract JSON from the response
      const jsonMatch = response.match(/```json\n([\s\S]*?)\n```/) || 
                        response.match(/{[\s\S]*?}/);
      
      if (jsonMatch) {
        const jsonStr = jsonMatch[1] || jsonMatch[0];
        return JSON.parse(jsonStr);
      }
      
      // If no valid JSON found, create a default response
      return {
        category: "unclear",
        action: "unknown",
        parameters: {}
      };
    } catch (error) {
      console.error('Error parsing prompt with Gemini:', error);
      // Return a default intent object in case of error
      return {
        category: "unclear",
        action: "unknown",
        parameters: {}
      };
    }
  }

  /**
   * Present options to the user and get their selection
   * @param {Array} options - List of options to present
   * @param {Object} userDetails - User preferences and details
   * @returns {Object} The selected option
   */
  async presentOptions(options, userDetails) {
    try {
      // Format options and user preferences for Gemini
      const formattedOptions = JSON.stringify(options, null, 2);
      const formattedPreferences = JSON.stringify(userDetails.preferences || {}, null, 2);
      
      const promptText = `
        I have a list of options and user preferences. Please rank these options based on how well they match the user preferences.
        
        Options:
        ${formattedOptions}
        
        User Preferences:
        ${formattedPreferences}
        
        Return only the index (0-based) of the best option as a single number.
      `;
      
      const response = await this._generateContent(promptText);
      
      // Try to extract an index number from the response
      const indexMatch = response.match(/\d+/);
      if (indexMatch) {
        const selectedIndex = parseInt(indexMatch[0]);
        // Ensure the index is valid
        if (selectedIndex >= 0 && selectedIndex < options.length) {
          return options[selectedIndex];
        }
      }
      
      // Default to the first option if parsing fails
      return options[0];
    } catch (error) {
      console.error('Error presenting options with Gemini:', error);
      // Default to returning the first option in case of error
      return options[0];
    }
  }

  /**
   * Generate a natural language response to the user
   * @param {Object} data - Data to include in the response
   * @param {string} context - Context of the interaction
   * @returns {string} Natural language response
   */
  async generateResponse(data, context) {
    try {
      let promptText;
      
      if (context === 'booking_cancellation') {
        promptText = `
          Generate a natural language response for a booking cancellation:
          
          Booking ID: ${data.bookingId}
          Cancellation ID: ${data.cancellationId}
          Refund Amount: ${data.refundAmount} ${data.refundToken}
          Cancellation Fee: ${data.cancellationFee} ${data.refundToken}
          Booking Type: ${data.bookingType}
          
          The response should be conversational, apologize for any inconvenience, 
          confirm the cancellation was successful, explain the refund (including any fees), 
          and provide the cancellation ID for reference.
        `;
      } else {
        promptText = `
          Generate a natural language response to the user based on the following data and context:
          
          Data: ${JSON.stringify(data, null, 2)}
          Context: ${context}
          
          The response should be conversational, helpful, and include relevant details from the data.
          Don't include any JSON formatting, code blocks, or technical jargon.
        `;
      }
      
      return await this._generateContent(promptText);
    } catch (error) {
      console.error('Error generating response with Gemini:', error);
      // Return a simple fallback message
      if (context === 'unclear_intent') {
        return "I'm not sure what you're asking for. Could you please provide more details?";
      }
      return `Your ${context} request was processed successfully!`;
    }
  }

  /**
   * Check the health of the Gemini service
   * @returns {boolean} Whether the service is healthy
   */
  async checkHealth() {
    try {
      // Simple health check by generating a basic response
      const result = await this.model.generateContent("Hello, are you working?");
      return result.response !== null;
    } catch (error) {
      console.error('Gemini health check failed:', error);
      return false;
    }
  }
}

module.exports = new GeminiService();